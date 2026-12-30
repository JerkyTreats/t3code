// oxlint-disable effecttsgo/node-builtin-import -- Content-addressed skill verification hashes raw UTF-8 bytes synchronously.
import * as NodeCrypto from "node:crypto";
import {
  IsoDateTime,
  NonNegativeInt,
  ProviderSessionId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  BundledSkillDigest,
  BundledSkillId,
  GlobalAgentInstructionsError,
  utf8ByteLength,
  type BundledSkillSummary,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  getBundledSkill,
  listBundledSkillSummaries,
  listBundledSkills,
} from "@t3tools/provider-core/server/bundledSkills";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

const RECEIPT_RETENTION_MS = 365 * 24 * 60 * 60 * 1_000;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const SKILL_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const utf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export const BundledSkillReadReceipt = Schema.Struct({
  threadId: ThreadId,
  providerSessionId: Schema.NullOr(ProviderSessionId),
  skillId: BundledSkillId,
  skillDigest: BundledSkillDigest,
  readAt: IsoDateTime,
});
export type BundledSkillReadReceipt = typeof BundledSkillReadReceipt.Type;

const ReceiptMetaDocument = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  recordingStartedAt: IsoDateTime,
});

const decodeReceipt = Schema.decodeUnknownOption(Schema.fromJsonString(BundledSkillReadReceipt));
const encodeReceipt = Schema.encodeSync(Schema.fromJsonString(BundledSkillReadReceipt));
const decodeMeta = Schema.decodeUnknownOption(Schema.fromJsonString(ReceiptMetaDocument));
const encodeMeta = Schema.encodeSync(Schema.fromJsonString(ReceiptMetaDocument));

export interface BundledSkillReadResult {
  readonly skillId: BundledSkillId;
  readonly skillDigest: BundledSkillDigest;
  readonly byteLength: typeof NonNegativeInt.Type;
  readonly content: string;
}

export interface BundledSkillReceiptSnapshot {
  readonly recordingStartedAt: IsoDateTime | null;
  readonly receipts: ReadonlyArray<BundledSkillReadReceipt>;
}

export interface KnownBundledSkillDigest {
  readonly skillId: BundledSkillId;
  readonly skillDigest: BundledSkillDigest;
}

function sha256HexBytes(bytes: Uint8Array): string {
  return NodeCrypto.createHash("sha256").update(bytes).digest("hex");
}

function storageFailure(message: string) {
  return (cause: unknown) =>
    new GlobalAgentInstructionsError({
      code: "storage_error",
      message: `${message}: ${cause instanceof Error ? cause.message : String(cause)}`,
    });
}

/**
 * Durable fork owner for T3-bundled skills: write-once `<stateDir>/bundled-skills/<id>/<digest>/SKILL.md`
 * files (`0o444`), raw-byte SHA-256 verification, and 365-day `skill-reads.ndjson` MCP receipts.
 */
export class BundledSkillsService extends Context.Service<
  BundledSkillsService,
  {
    readonly listAvailable: ReadonlyArray<BundledSkillSummary>;
    readonly listKnownSkillDigests: Effect.Effect<ReadonlyArray<KnownBundledSkillDigest>>;
    readonly ensureMaterialized: (
      skillId?: string,
    ) => Effect.Effect<void, GlobalAgentInstructionsError>;
    readonly readSkill: (input: {
      readonly skillId: BundledSkillId;
      readonly digest?: BundledSkillDigest;
    }) => Effect.Effect<BundledSkillReadResult, GlobalAgentInstructionsError>;
    readonly recordReadReceipt: (input: {
      readonly threadId: ThreadId;
      readonly providerSessionId: ProviderSessionId | null;
      readonly skillId: BundledSkillId;
      readonly skillDigest: BundledSkillDigest;
    }) => Effect.Effect<void>;
    readonly readReceipts: Effect.Effect<BundledSkillReceiptSnapshot>;
    readonly deleteReceiptsForThread: (threadId: ThreadId) => Effect.Effect<void>;
  }
>()("t3/globalAgentInstructions/BundledSkillsService") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;

  const skillsRoot = path.join(config.stateDir, "bundled-skills");
  const receiptsDir = path.join(config.stateDir, "global-agent-instructions");
  const receiptsFile = path.join(receiptsDir, "skill-reads.ndjson");
  const receiptsMetaFile = path.join(receiptsDir, "skill-reads.meta.json");

  const writeLock = yield* Semaphore.make(1);
  const receiptLock = yield* Semaphore.make(1);
  // Bounded tombstones prevent concurrent in-flight MCP reads from recreating deleted-thread receipts (#18).
  const deletedThreadIds = new Set<ThreadId>();
  const MAX_DELETED_TOMBSTONES = 10_000;
  let recordingStartedAtCache: IsoDateTime | null = null;

  const immutableSkillPath = (skillId: string, digest: string): string => {
    const resolved = path.resolve(skillsRoot, skillId, digest, "SKILL.md");
    const rootWithSep = skillsRoot.endsWith(path.sep) ? skillsRoot : `${skillsRoot}${path.sep}`;
    if (!resolved.startsWith(rootWithSep)) {
      throw new Error(`Invalid bundled skill path for '${skillId}'.`);
    }
    return resolved;
  };

  const ensureRecordingMetaLocked = Effect.gen(function* () {
    if (recordingStartedAtCache !== null) return recordingStartedAtCache;
    const existingRaw = yield* fileSystem
      .readFileString(receiptsMetaFile)
      .pipe(Effect.orElseSucceed(() => null));
    if (existingRaw !== null) {
      const decoded = decodeMeta(existingRaw);
      if (decoded._tag === "Some") {
        recordingStartedAtCache = decoded.value.recordingStartedAt;
        return recordingStartedAtCache;
      }
    }
    const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
    yield* fileSystem
      .makeDirectory(receiptsDir, { recursive: true })
      .pipe(Effect.ignore({ log: true }));
    const tmp = `${receiptsMetaFile}.tmp-${yield* Clock.currentTimeMillis}-${NodeCrypto.randomUUID().slice(0, 8)}`;
    yield* fileSystem
      .writeFileString(tmp, `${encodeMeta({ schemaVersion: 1, recordingStartedAt: now })}\n`, {
        mode: 0o600,
      })
      .pipe(
        Effect.andThen(fileSystem.rename(tmp, receiptsMetaFile)),
        Effect.catch(() => fileSystem.remove(tmp, { force: true }).pipe(Effect.ignore)),
      );
    recordingStartedAtCache = now;
    return now;
  });

  const parseReceiptsRaw = (
    raw: string,
    cutoffMs: number,
  ): {
    readonly receipts: Array<BundledSkillReadReceipt>;
    readonly hadInvalidOrExpired: boolean;
    readonly hadUnterminatedTail: boolean;
  } => {
    const hadUnterminatedTail = raw.length > 0 && !raw.endsWith("\n");
    const lines = raw.split("\n");
    const receipts: Array<BundledSkillReadReceipt> = [];
    let hadInvalidOrExpired = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      const decoded = decodeReceipt(trimmed);
      if (decoded._tag !== "Some") {
        hadInvalidOrExpired = true;
        continue;
      }
      const ms = Date.parse(decoded.value.readAt);
      if (Number.isFinite(ms) && ms < cutoffMs) {
        hadInvalidOrExpired = true;
        continue;
      }
      receipts.push(decoded.value);
    }
    return { receipts, hadInvalidOrExpired, hadUnterminatedTail };
  };

  const rewriteReceiptsLocked = Effect.fn("BundledSkillsService.rewriteReceiptsLocked")(function* (
    receipts: ReadonlyArray<BundledSkillReadReceipt>,
    nowMs: number,
  ) {
    yield* fileSystem.makeDirectory(receiptsDir, { recursive: true });
    const nextContent =
      receipts.length === 0 ? "" : `${receipts.map((row) => encodeReceipt(row)).join("\n")}\n`;
    const tmp = `${receiptsFile}.tmp-${nowMs}-${NodeCrypto.randomUUID().slice(0, 8)}`;
    yield* fileSystem.writeFileString(tmp, nextContent, { mode: 0o600 }).pipe(
      Effect.andThen(fileSystem.rename(tmp, receiptsFile)),
      Effect.onError(() => fileSystem.remove(tmp, { force: true }).pipe(Effect.ignore)),
    );
  });

  const pruneReceiptsOnDiskLocked = Effect.gen(function* () {
    const raw = yield* fileSystem
      .readFileString(receiptsFile)
      .pipe(Effect.orElseSucceed(() => null));
    if (raw === null) return;
    const nowMs = yield* Clock.currentTimeMillis;
    const parsed = parseReceiptsRaw(raw, nowMs - RECEIPT_RETENTION_MS);
    if (parsed.hadInvalidOrExpired || parsed.hadUnterminatedTail) {
      yield* rewriteReceiptsLocked(parsed.receipts, nowMs);
    }
  });

  /**
   * True write-once materialization: enforces mode `0o444` on matching existing files, refuses to
   * overwrite mismatching bytes on disk (fails closed), and always verifies file presence (#14, #15).
   */
  const materializeOne = Effect.fn("BundledSkillsService.materializeOne")(function* (
    skillId: string,
    digest: string,
    content: string,
  ) {
    yield* writeLock.withPermits(1)(
      Effect.gen(function* () {
        const target = immutableSkillPath(skillId, digest);
        const existingBytes = yield* fileSystem.readFile(target).pipe(
          Effect.catchTags({
            PlatformError: (err) =>
              err.reason._tag === "NotFound"
                ? Effect.succeed<Uint8Array | null>(null)
                : Effect.fail(storageFailure("Could not inspect immutable bundled skill")(err)),
          }),
        );
        if (existingBytes !== null) {
          if (sha256HexBytes(existingBytes) !== digest) {
            return yield* new GlobalAgentInstructionsError({
              code: "storage_error",
              message: `Immutable bundled skill '${skillId}' at digest '${digest}' failed integrity check on disk.`,
            });
          }
          yield* fileSystem
            .chmod(target, 0o444)
            .pipe(Effect.mapError(storageFailure("Could not enforce read-only mode on skill")));
          return;
        }
        const dir = path.dirname(target);
        yield* fileSystem
          .makeDirectory(dir, { recursive: true, mode: 0o755 })
          .pipe(Effect.mapError(storageFailure("Could not create bundled skill directory")));
        const tmp = `${target}.tmp-${yield* Clock.currentTimeMillis}-${NodeCrypto.randomUUID().slice(0, 8)}`;
        yield* fileSystem.writeFile(tmp, new TextEncoder().encode(content), { mode: 0o444 }).pipe(
          Effect.andThen(fileSystem.chmod(tmp, 0o444)),
          Effect.andThen(fileSystem.rename(tmp, target)),
          Effect.onError(() => fileSystem.remove(tmp, { force: true }).pipe(Effect.ignore)),
          Effect.mapError(storageFailure("Could not materialize bundled skill")),
        );
      }),
    );
  });

  const ensureMaterialized: BundledSkillsService["Service"]["ensureMaterialized"] = Effect.fn(
    "BundledSkillsService.ensureMaterialized",
  )(function* (skillId) {
    const targets =
      skillId === undefined
        ? listBundledSkills()
        : (() => {
            const found = getBundledSkill(skillId);
            return found === undefined ? [] : [found];
          })();
    for (const skill of targets) {
      yield* materializeOne(skill.id, skill.digest, skill.content);
    }
  });

  // Materialize shipped skills, initialize receipt metadata, and physically prune expired receipts.
  yield* ensureMaterialized().pipe(Effect.ignore({ log: true }));
  yield* receiptLock
    .withPermits(1)(ensureRecordingMetaLocked.pipe(Effect.andThen(pruneReceiptsOnDiskLocked)))
    .pipe(Effect.ignore({ log: true }));

  const listKnownSkillDigests: BundledSkillsService["Service"]["listKnownSkillDigests"] =
    Effect.gen(function* () {
      const seen = new Map<string, KnownBundledSkillDigest>();
      for (const embedded of listBundledSkills()) {
        const key = `${embedded.id}:${embedded.digest}`;
        seen.set(key, {
          skillId: embedded.id,
          skillDigest: BundledSkillDigest.make(embedded.digest),
        });
      }
      const skillDirs = yield* fileSystem
        .readDirectory(skillsRoot)
        .pipe(Effect.orElseSucceed(() => []));
      for (const skillDir of skillDirs) {
        if (!SKILL_ID_RE.test(skillDir)) continue;
        const digestDirs = yield* fileSystem
          .readDirectory(path.join(skillsRoot, skillDir))
          .pipe(Effect.orElseSucceed(() => []));
        for (const digestDir of digestDirs) {
          if (!SHA256_HEX_RE.test(digestDir)) continue;
          const key = `${skillDir}:${digestDir}`;
          if (seen.has(key)) continue;
          const target = immutableSkillPath(skillDir, digestDir);
          const rawBytes = yield* fileSystem
            .readFile(target)
            .pipe(Effect.orElseSucceed(() => null));
          if (rawBytes !== null && sha256HexBytes(rawBytes) === digestDir) {
            seen.set(key, {
              skillId: BundledSkillId.make(skillDir),
              skillDigest: BundledSkillDigest.make(digestDir),
            });
          }
        }
      }
      return [...seen.values()];
    });

  const readSkill: BundledSkillsService["Service"]["readSkill"] = Effect.fn(
    "BundledSkillsService.readSkill",
  )(function* (input) {
    const embedded = getBundledSkill(input.skillId);
    if (input.digest === undefined) {
      if (embedded === undefined) {
        return yield* new GlobalAgentInstructionsError({
          code: "not_found",
          message: `Bundled skill '${input.skillId}' is not available in this server build.`,
        });
      }
      yield* materializeOne(embedded.id, embedded.digest, embedded.content);
      return {
        skillId: embedded.id,
        skillDigest: BundledSkillDigest.make(embedded.digest),
        byteLength: NonNegativeInt.make(embedded.byteLength),
        content: embedded.content,
      };
    }

    if (!SHA256_HEX_RE.test(input.digest)) {
      return yield* new GlobalAgentInstructionsError({
        code: "invalid_rule",
        message: "Bundled skill digest must be a 64-character lowercase SHA-256 hex string.",
      });
    }

    if (embedded !== undefined && embedded.digest === input.digest) {
      yield* materializeOne(embedded.id, embedded.digest, embedded.content);
      return {
        skillId: embedded.id,
        skillDigest: BundledSkillDigest.make(embedded.digest),
        byteLength: NonNegativeInt.make(embedded.byteLength),
        content: embedded.content,
      };
    }

    // Historical pinned digest lookup from immutable disk store; verify RAW BYTES SHA-256 (#15).
    const target = immutableSkillPath(input.skillId, input.digest);
    const diskBytes = yield* fileSystem.readFile(target).pipe(Effect.orElseSucceed(() => null));
    if (diskBytes === null || sha256HexBytes(diskBytes) !== input.digest) {
      return yield* new GlobalAgentInstructionsError({
        code: "not_found",
        message: `Bundled skill '${input.skillId}' at digest '${input.digest}' was not found.`,
      });
    }
    const diskContent = yield* Effect.try({
      try: () => utf8Decoder.decode(diskBytes),
      catch: () =>
        new GlobalAgentInstructionsError({
          code: "not_found",
          message: `Bundled skill '${input.skillId}' at digest '${input.digest}' is not valid UTF-8.`,
        }),
    });
    return {
      skillId: input.skillId,
      skillDigest: input.digest,
      byteLength: NonNegativeInt.make(utf8ByteLength(diskContent)),
      content: diskContent,
    };
  });

  const recordReadReceipt: BundledSkillsService["Service"]["recordReadReceipt"] = Effect.fn(
    "BundledSkillsService.recordReadReceipt",
  )(function* (input) {
    yield* receiptLock
      .withPermits(1)(
        Effect.gen(function* () {
          if (deletedThreadIds.has(input.threadId)) return;
          yield* ensureRecordingMetaLocked;
          yield* fileSystem.makeDirectory(receiptsDir, { recursive: true });
          const nowMs = yield* Clock.currentTimeMillis;
          const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
          const nextEntry: BundledSkillReadReceipt = {
            threadId: input.threadId,
            providerSessionId: input.providerSessionId,
            skillId: input.skillId,
            skillDigest: input.skillDigest,
            readAt: now,
          };
          // Repair any unterminated crash tail or expired lines before appending (#16, #17).
          const existingRaw = yield* fileSystem
            .readFileString(receiptsFile)
            .pipe(Effect.orElseSucceed(() => null));
          if (existingRaw !== null) {
            const parsed = parseReceiptsRaw(existingRaw, nowMs - RECEIPT_RETENTION_MS);
            if (parsed.hadUnterminatedTail || parsed.hadInvalidOrExpired) {
              yield* rewriteReceiptsLocked([...parsed.receipts, nextEntry], nowMs);
              return;
            }
          }
          yield* fileSystem.writeFileString(receiptsFile, `${encodeReceipt(nextEntry)}\n`, {
            flag: "a",
            mode: 0o600,
          });
        }),
      )
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Failed to persist bundled skill read receipt", {
            skillId: input.skillId,
            threadId: input.threadId,
            cause,
          }),
        ),
      );
  });

  const readReceipts: BundledSkillsService["Service"]["readReceipts"] = receiptLock
    .withPermits(1)(
      Effect.gen(function* () {
        const nowMs = yield* Clock.currentTimeMillis;
        const cutoffMs = nowMs - RECEIPT_RETENTION_MS;
        let recordingStartedAt = recordingStartedAtCache;
        if (recordingStartedAt === null) {
          const metaRaw = yield* fileSystem
            .readFileString(receiptsMetaFile)
            .pipe(Effect.orElseSucceed(() => null));
          if (metaRaw !== null) {
            const decoded = decodeMeta(metaRaw);
            if (decoded._tag === "Some") {
              recordingStartedAt = decoded.value.recordingStartedAt;
              recordingStartedAtCache = recordingStartedAt;
            }
          }
        }
        const raw = yield* fileSystem
          .readFileString(receiptsFile)
          .pipe(Effect.orElseSucceed(() => null));
        if (raw === null) {
          return { recordingStartedAt, receipts: [] };
        }
        const parsed = parseReceiptsRaw(raw, cutoffMs);
        return { recordingStartedAt, receipts: parsed.receipts };
      }),
    )
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to read bundled skill read receipts", { cause }).pipe(
          Effect.as({ recordingStartedAt: recordingStartedAtCache, receipts: [] }),
        ),
      ),
    );

  const deleteReceiptsForThread: BundledSkillsService["Service"]["deleteReceiptsForThread"] =
    Effect.fn("BundledSkillsService.deleteReceiptsForThread")(function* (threadId) {
      yield* receiptLock
        .withPermits(1)(
          Effect.gen(function* () {
            if (deletedThreadIds.size >= MAX_DELETED_TOMBSTONES) {
              const oldest = deletedThreadIds.values().next().value;
              if (oldest !== undefined) deletedThreadIds.delete(oldest);
            }
            deletedThreadIds.add(threadId);
            const raw = yield* fileSystem
              .readFileString(receiptsFile)
              .pipe(Effect.orElseSucceed(() => null));
            if (raw === null) return;
            const nowMs = yield* Clock.currentTimeMillis;
            const parsed = parseReceiptsRaw(raw, nowMs - RECEIPT_RETENTION_MS);
            const kept = parsed.receipts.filter((row) => row.threadId !== threadId);
            yield* rewriteReceiptsLocked(kept, nowMs);
          }),
        )
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Failed to remove bundled skill read receipts for deleted thread", {
              threadId,
              cause,
            }),
          ),
        );
    });

  return {
    listAvailable: listBundledSkillSummaries(),
    listKnownSkillDigests,
    ensureMaterialized,
    readSkill,
    recordReadReceipt,
    readReceipts,
    deleteReceiptsForThread,
  };
});

export const layer = Layer.effect(BundledSkillsService, make);
