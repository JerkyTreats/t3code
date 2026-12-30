// oxlint-disable effecttsgo/node-builtin-import -- Snapshot index persists atomically under the server state directory.
import * as NodeCrypto from "node:crypto";
import { IsoDateTime, PositiveInt } from "@t3tools/contracts/baseSchemas";
import {
  EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
  GlobalAgentInstructionsError,
  GlobalRuleBundleSnapshot,
  GlobalRuleContentSnapshot,
  UNRESOLVED_BUNDLED_SKILL_DIGEST,
  type BundledSkillId,
  type GlobalAgentRuleId,
  type GlobalAgentRuleScope,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  computeGlobalRuleContentDigest,
  type CompiledGlobalAgentInstructions,
} from "@t3tools/provider-core/server/globalAgentInstructions";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as BundledSkillsService from "./BundledSkillsService.ts";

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
      readonly bundledSkillId?: BundledSkillId;
      readonly bundledSkillDigest?: string;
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
  const bundledSkills = yield* Effect.serviceOption(BundledSkillsService.BundledSkillsService);
  const snapshotFile = path.join(config.stateDir, "global-agent-instructions", "snapshots.json");
  const writes = yield* Semaphore.make(1);
  // In-process memo of already-persisted bundle digests so hot turn starts skip disk I/O.
  const knownBundles = new Set<string>();
  let backfilledHistoricalSnapshots = false;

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
        const nextBundledSkillId = input.bundledSkillId ?? existingRule?.bundledSkillId;
        const nextBundledSkillDigest = input.bundledSkillDigest ?? existingRule?.bundledSkillDigest;
        const needsSkillBackfill =
          existingRule !== undefined &&
          (existingRule.bundledSkillId !== nextBundledSkillId ||
            existingRule.bundledSkillDigest !== nextBundledSkillDigest);
        const unchanged =
          existingRule !== undefined &&
          existingRule.versions.length === versions.length &&
          prevMax === nextMax &&
          !needsSkillBackfill;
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
              ...(nextBundledSkillId === undefined ? {} : { bundledSkillId: nextBundledSkillId }),
              ...(nextBundledSkillDigest === undefined
                ? {}
                : { bundledSkillDigest: nextBundledSkillDigest }),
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
        .map(
          (rule) =>
            `${rule.id}@${rule.version}:${rule.bundledSkillId ?? ""}:${rule.bundledSkillDigest ?? ""}`,
        )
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
                ...(rule.bundledSkillId === undefined
                  ? {}
                  : { bundledSkillId: rule.bundledSkillId }),
                ...(rule.bundledSkillDigest === undefined
                  ? {}
                  : { bundledSkillDigest: rule.bundledSkillDigest }),
              };
              dirty = true;
            } else {
              const nextVersions = existing.versions.includes(rule.version)
                ? existing.versions
                : [...existing.versions, PositiveInt.make(rule.version)].toSorted((a, b) => a - b);
              const nextBundledSkillId = rule.bundledSkillId ?? existing.bundledSkillId;
              const nextBundledSkillDigest = rule.bundledSkillDigest ?? existing.bundledSkillDigest;
              const needsUpdate =
                nextVersions.length !== existing.versions.length ||
                existing.bundledSkillId !== nextBundledSkillId ||
                existing.bundledSkillDigest !== nextBundledSkillDigest;
              if (needsUpdate) {
                rulesByDigest[rule.ruleDigest] = {
                  ...existing,
                  versions: nextVersions,
                  ...(nextBundledSkillId === undefined
                    ? {}
                    : { bundledSkillId: nextBundledSkillId }),
                  ...(nextBundledSkillDigest === undefined
                    ? {}
                    : { bundledSkillDigest: nextBundledSkillDigest }),
                };
                dirty = true;
              }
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

          const existingBundle = ownGet(bundlesByDigest, compiled.bundleDigest);
          if (existingBundle === undefined) {
            bundlesByDigest[compiled.bundleDigest] = {
              bundleDigest: compiled.bundleDigest,
              rules: [...compiled.snapshotEntries],
              firstSeenAt: now,
            };
            dirty = true;
          } else {
            // Backfill bundledSkillId / bundledSkillDigest if a rollback stripped them from disk.
            const compiledById = new Map(
              compiled.snapshotEntries.map((entry) => [entry.id, entry] as const),
            );
            let bundleNeedsBackfill = false;
            const mergedRules = existingBundle.rules.map((entry) => {
              const fresh = compiledById.get(entry.id);
              if (fresh === undefined) return entry;
              const nextSkillId = fresh.bundledSkillId ?? entry.bundledSkillId;
              const nextSkillDigest = fresh.bundledSkillDigest ?? entry.bundledSkillDigest;
              if (
                entry.bundledSkillId !== nextSkillId ||
                entry.bundledSkillDigest !== nextSkillDigest
              ) {
                bundleNeedsBackfill = true;
                return {
                  ...entry,
                  ...(nextSkillId === undefined ? {} : { bundledSkillId: nextSkillId }),
                  ...(nextSkillDigest === undefined ? {} : { bundledSkillDigest: nextSkillDigest }),
                };
              }
              return entry;
            });
            if (bundleNeedsBackfill) {
              bundlesByDigest[compiled.bundleDigest] = {
                ...existingBundle,
                rules: mergedRules,
              };
              dirty = true;
            }
          }

          // Once per store lifetime, recover stripped bundledSkill* metadata on ALL historical
          // snapshots by matching ruleDigest against all known embedded + on-disk immutable skills
          // AND the explicit `unresolved` marker for known skill IDs (#24).
          if (!backfilledHistoricalSnapshots && Option.isSome(bundledSkills)) {
            backfilledHistoricalSnapshots = true;
            const knownDigests = yield* bundledSkills.value.listKnownSkillDigests;
            const knownSkillIds = new Set<BundledSkillId>(
              knownDigests.map((entry) => entry.skillId),
            );
            for (const rule of compiled.activeRules) {
              if (rule.bundledSkillId !== undefined) knownSkillIds.add(rule.bundledSkillId);
            }
            const candidates: Array<{
              readonly skillId: BundledSkillId;
              readonly skillDigest: string;
            }> = [
              ...knownDigests,
              ...[...knownSkillIds].map((skillId) => ({
                skillId,
                skillDigest: UNRESOLVED_BUNDLED_SKILL_DIGEST,
              })),
            ];
            if (candidates.length > 0) {
              for (const [digestKey, snap] of Object.entries(rulesByDigest)) {
                if (snap.bundledSkillId !== undefined && snap.bundledSkillDigest !== undefined) {
                  continue;
                }
                for (const candidate of candidates) {
                  const probe = computeGlobalRuleContentDigest(
                    {
                      id: snap.id,
                      scope: snap.scope,
                      body: snap.body,
                      bundledSkillId: candidate.skillId,
                    },
                    () =>
                      candidate.skillDigest === UNRESOLVED_BUNDLED_SKILL_DIGEST
                        ? undefined
                        : candidate.skillDigest,
                  );
                  if (probe === snap.ruleDigest) {
                    rulesByDigest[digestKey] = {
                      ...snap,
                      bundledSkillId: candidate.skillId,
                      bundledSkillDigest: candidate.skillDigest,
                    };
                    dirty = true;
                    break;
                  }
                }
              }
              for (const [bundleKey, bundleSnap] of Object.entries(bundlesByDigest)) {
                let changed = false;
                const nextEntries = bundleSnap.rules.map((entry) => {
                  if (
                    entry.bundledSkillId !== undefined &&
                    entry.bundledSkillDigest !== undefined
                  ) {
                    return entry;
                  }
                  const recovered = ownGet(rulesByDigest, entry.ruleDigest);
                  if (
                    recovered?.bundledSkillId !== undefined &&
                    recovered.bundledSkillDigest !== undefined
                  ) {
                    changed = true;
                    return {
                      ...entry,
                      bundledSkillId: recovered.bundledSkillId,
                      bundledSkillDigest: recovered.bundledSkillDigest,
                    };
                  }
                  return entry;
                });
                if (changed) {
                  bundlesByDigest[bundleKey] = { ...bundleSnap, rules: nextEntries };
                  dirty = true;
                }
              }
            }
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
