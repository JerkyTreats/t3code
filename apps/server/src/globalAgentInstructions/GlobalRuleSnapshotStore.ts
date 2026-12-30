// oxlint-disable effecttsgo/node-builtin-import -- Snapshot index persists atomically under the server state directory.
import * as NodeCrypto from "node:crypto";
import { IsoDateTime, PositiveInt } from "@t3tools/contracts/baseSchemas";
import {
  EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
  GlobalAgentInstructionsError,
  GlobalRuleBundleSnapshot,
  GlobalRuleContentSnapshot,
  type GlobalAgentRuleId,
  type GlobalAgentRuleScope,
} from "@t3tools/contracts/globalAgentInstructions";
import type { CompiledGlobalAgentInstructions } from "@t3tools/provider-core/server/globalAgentInstructions";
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

const GlobalRuleSnapshotDocument = Schema.Struct({
  schemaVersion: Schema.Literal(1).pipe(Schema.withDecodingDefault(Effect.succeed(1 as const))),
  maxVersionByRuleId: Schema.Record(Schema.String, PositiveInt).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  rulesByDigest: Schema.Record(Schema.String, GlobalRuleContentSnapshot).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  bundlesByDigest: Schema.Record(Schema.String, GlobalRuleBundleSnapshot).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
});
export type GlobalRuleSnapshotDocument = typeof GlobalRuleSnapshotDocument.Type;

const EMPTY_SNAPSHOT_DOCUMENT: GlobalRuleSnapshotDocument = {
  schemaVersion: 1,
  maxVersionByRuleId: {},
  rulesByDigest: {},
  bundlesByDigest: {},
};

const decodeDocument = Schema.decodeUnknownEffect(
  Schema.fromJsonString(GlobalRuleSnapshotDocument),
);
const encodeDocument = Schema.encodeEffect(Schema.fromJsonString(GlobalRuleSnapshotDocument));

/**
 * Durable fork-owned content-addressed snapshot store for global agent instructions.
 *
 * Persists at `stateDir/global-agent-instructions/snapshots.json` with zero SQLite migrations.
 * Ensures every `bundleDigest` stamped on an `OrchestrationV2ProviderTurn` resolves to its exact
 * rule list and body text, and preserves monotonic `version` history across edits and deletions.
 */
export class GlobalRuleSnapshotStore extends Context.Service<
  GlobalRuleSnapshotStore,
  {
    readonly readAll: Effect.Effect<GlobalRuleSnapshotDocument, GlobalAgentInstructionsError>;
    readonly maxVersionForId: (
      id: GlobalAgentRuleId,
    ) => Effect.Effect<number, GlobalAgentInstructionsError>;
    readonly recordRuleSnapshot: (input: {
      readonly id: GlobalAgentRuleId;
      readonly version: number;
      readonly scope: GlobalAgentRuleScope;
      readonly ruleDigest: string;
      readonly body: string;
      readonly byteLength: number;
    }) => Effect.Effect<void, GlobalAgentInstructionsError>;
    /**
     * Ensures the bundle and every rule digest inside it are persisted before a turn stamps
     * `bundleDigest`. Fast no-op when already cached in memory.
     */
    readonly ensureBundleSnapshot: (
      compiled: CompiledGlobalAgentInstructions,
    ) => Effect.Effect<void, GlobalAgentInstructionsError>;
  }
>()("t3/globalAgentInstructions/GlobalRuleSnapshotStore") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const snapshotFile = path.join(config.stateDir, "global-agent-instructions", "snapshots.json");
  const writes = yield* Semaphore.make(1);
  // In-process memo of already-persisted bundle digests so hot turn starts skip disk I/O.
  const knownBundles = new Set<string>();

  const storageError = (message: string) => (cause: unknown) =>
    new GlobalAgentInstructionsError({
      code: "storage_error",
      message: `${message}: ${String(cause)}`,
    });

  const setAside = Effect.fn("GlobalRuleSnapshotStore.setAside")(function* (cause: unknown) {
    const aside = `${snapshotFile}.corrupt-${yield* Clock.currentTimeMillis}-${NodeCrypto.randomUUID().slice(0, 8)}`;
    yield* fileSystem.rename(snapshotFile, aside).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.void
            : Effect.fail(storageError("Could not move corrupt snapshot file")(error)),
      }),
    );
    yield* Effect.logWarning(
      `Global agent instructions snapshot index was invalid and moved to ${path.basename(aside)}.`,
      cause,
    );
    knownBundles.clear();
    return EMPTY_SNAPSHOT_DOCUMENT;
  });

  const readFile = <E>(
    onInvalid: (
      cause: unknown,
    ) => Effect.Effect<GlobalRuleSnapshotDocument, GlobalAgentInstructionsError | E>,
  ) =>
    fileSystem.readFileString(snapshotFile).pipe(
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed(null)
            : Effect.fail(storageError("Could not read global rule snapshots")(error)),
      }),
      Effect.flatMap((contents) =>
        contents === null
          ? Effect.succeed(EMPTY_SNAPSHOT_DOCUMENT)
          : decodeDocument(contents).pipe(Effect.catch(onInvalid)),
      ),
    );

  const readLocked = readFile(setAside);
  const readAll = readFile(() => writes.withPermits(1)(readLocked));

  const writeLocked = Effect.fn("GlobalRuleSnapshotStore.writeLocked")(function* (
    doc: GlobalRuleSnapshotDocument,
  ) {
    const encoded = yield* encodeDocument(doc).pipe(
      Effect.mapError(storageError("Could not encode global rule snapshots")),
    );
    const temp = `${snapshotFile}.${NodeCrypto.randomUUID()}.tmp`;
    yield* fileSystem
      .makeDirectory(path.dirname(snapshotFile), { recursive: true })
      .pipe(
        Effect.andThen(fileSystem.writeFileString(temp, encoded)),
        Effect.andThen(fileSystem.rename(temp, snapshotFile)),
        Effect.mapError(storageError("Could not write global rule snapshots")),
      );
  });

  const ownGet = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
    Object.hasOwn(record, key) ? record[key] : undefined;

  const maxVersionForId: GlobalRuleSnapshotStore["Service"]["maxVersionForId"] = (id) =>
    readAll.pipe(Effect.map((doc) => ownGet(doc.maxVersionByRuleId, id) ?? 0));

  const recordRuleSnapshot: GlobalRuleSnapshotStore["Service"]["recordRuleSnapshot"] = (input) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* readLocked;
        const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
        const existingRule = ownGet(current.rulesByDigest, input.ruleDigest);
        const versions = existingRule
          ? existingRule.versions.includes(input.version)
            ? existingRule.versions
            : [...existingRule.versions, input.version].toSorted((a, b) => a - b)
          : [input.version];
        const prevMax = ownGet(current.maxVersionByRuleId, input.id) ?? 0;
        const nextMax = Math.max(prevMax, input.version);
        const unchanged =
          existingRule !== undefined &&
          existingRule.versions.length === versions.length &&
          prevMax === nextMax;
        if (unchanged) return;
        const next: GlobalRuleSnapshotDocument = {
          schemaVersion: 1,
          maxVersionByRuleId: {
            ...current.maxVersionByRuleId,
            [input.id]: PositiveInt.make(nextMax),
          },
          rulesByDigest: {
            ...current.rulesByDigest,
            [input.ruleDigest]: {
              ruleDigest: input.ruleDigest,
              id: input.id,
              scope: input.scope,
              body: input.body,
              byteLength: input.byteLength,
              firstSeenAt: existingRule?.firstSeenAt ?? now,
              versions: versions.map((version) => PositiveInt.make(version)),
            },
          },
          bundlesByDigest: current.bundlesByDigest,
        };
        yield* writeLocked(next);
      }),
    );

  const ensureBundleSnapshot: GlobalRuleSnapshotStore["Service"]["ensureBundleSnapshot"] = (
    compiled,
  ) =>
    Effect.suspend(() => {
      const cacheKey = `${compiled.bundleDigest}|${compiled.activeRules
        .map((rule) => `${rule.id}@${rule.version}`)
        .join(",")}`;
      if (knownBundles.has(cacheKey)) return Effect.void;
      return writes.withPermits(1)(
        Effect.gen(function* () {
          if (knownBundles.has(cacheKey)) return;
          const current = yield* readLocked;
          const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
          let dirty = false;
          const maxVersionByRuleId: Record<string, typeof PositiveInt.Type> = {
            ...current.maxVersionByRuleId,
          };
          const rulesByDigest: Record<string, GlobalRuleContentSnapshot> = {
            ...current.rulesByDigest,
          };
          const bundlesByDigest: Record<string, GlobalRuleBundleSnapshot> = {
            ...current.bundlesByDigest,
          };

          for (const rule of compiled.activeRules) {
            const prevMax = ownGet(maxVersionByRuleId, rule.id) ?? 0;
            if (rule.version > prevMax) {
              maxVersionByRuleId[rule.id] = PositiveInt.make(rule.version);
              dirty = true;
            }
            const existing = ownGet(rulesByDigest, rule.ruleDigest);
            if (existing === undefined) {
              rulesByDigest[rule.ruleDigest] = {
                ruleDigest: rule.ruleDigest,
                id: rule.id,
                scope: rule.scope,
                body: rule.body,
                byteLength: rule.byteLength,
                firstSeenAt: now,
                versions: [PositiveInt.make(rule.version)],
              };
              dirty = true;
            } else if (!existing.versions.includes(rule.version)) {
              rulesByDigest[rule.ruleDigest] = {
                ...existing,
                versions: [...existing.versions, PositiveInt.make(rule.version)].toSorted(
                  (a, b) => a - b,
                ),
              };
              dirty = true;
            }
          }

          if (ownGet(bundlesByDigest, EMPTY_GLOBAL_RULE_BUNDLE_DIGEST) === undefined) {
            bundlesByDigest[EMPTY_GLOBAL_RULE_BUNDLE_DIGEST] = {
              bundleDigest: EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
              rules: [],
              firstSeenAt: now,
            };
            dirty = true;
          }

          if (ownGet(bundlesByDigest, compiled.bundleDigest) === undefined) {
            bundlesByDigest[compiled.bundleDigest] = {
              bundleDigest: compiled.bundleDigest,
              rules: [...compiled.snapshotEntries],
              firstSeenAt: now,
            };
            dirty = true;
          }

          if (dirty) {
            yield* writeLocked({
              schemaVersion: 1,
              maxVersionByRuleId,
              rulesByDigest,
              bundlesByDigest,
            });
          }
          knownBundles.add(cacheKey);
        }),
      );
    });

  return {
    readAll,
    maxVersionForId,
    recordRuleSnapshot,
    ensureBundleSnapshot,
  };
});

export const layer = Layer.effect(GlobalRuleSnapshotStore, make);
