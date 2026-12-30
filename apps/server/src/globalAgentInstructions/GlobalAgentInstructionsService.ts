import * as NodeOS from "node:os";
import { IsoDateTime, PositiveInt } from "@t3tools/contracts/baseSchemas";
import {
  GlobalAgentInstructionsError,
  type GlobalAgentInstructionRule,
  type GlobalAgentInstructionsDeleteRuleInput,
  type GlobalAgentInstructionsSetRuleEnabledInput,
  type GlobalAgentInstructionsSettings,
  type GlobalAgentInstructionsUpsertRuleInput,
  type NativeInstructionOverlapFinding,
  type NativeInstructionOverlapReport,
  utf8ByteLength,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  computeGlobalRuleContentDigest,
  validateGlobalAgentInstructionRules,
} from "@t3tools/provider-core/server/globalAgentInstructions";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSettings from "../serverSettings.ts";
import * as GlobalRuleSnapshotStore from "./GlobalRuleSnapshotStore.ts";

const isGlobalAgentInstructionsError = Schema.is(GlobalAgentInstructionsError);

const NATIVE_INSTRUCTION_FILES = [
  { provider: "claude" as const, relativeParts: [".claude", "CLAUDE.md"], fileName: "CLAUDE.md" },
  { provider: "codex" as const, relativeParts: [".codex", "AGENTS.md"], fileName: "AGENTS.md" },
  { provider: "gemini" as const, relativeParts: [".gemini", "GEMINI.md"], fileName: "GEMINI.md" },
] as const;

function collectOverlapTerms(
  rules: ReadonlyArray<GlobalAgentInstructionRule>,
): ReadonlyArray<string> {
  // Never include owner-only `signal` keywords so read/analytics APIs cannot leak them.
  const terms = new Set<string>();
  for (const rule of rules) {
    terms.add(rule.id.toLowerCase());
    if (rule.id.includes("optima")) terms.add("optima");
  }
  return [...terms];
}

/**
 * Durable fork owner for mutating versioned `globalAgentInstructions` and checking native
 * provider user-instruction overlap (strictly read-only).
 */
export class GlobalAgentInstructionsService extends Context.Service<
  GlobalAgentInstructionsService,
  {
    readonly upsertRule: (
      input: GlobalAgentInstructionsUpsertRuleInput,
    ) => Effect.Effect<GlobalAgentInstructionsSettings, GlobalAgentInstructionsError>;
    readonly deleteRule: (
      input: GlobalAgentInstructionsDeleteRuleInput,
    ) => Effect.Effect<GlobalAgentInstructionsSettings, GlobalAgentInstructionsError>;
    readonly setRuleEnabled: (
      input: GlobalAgentInstructionsSetRuleEnabledInput,
    ) => Effect.Effect<GlobalAgentInstructionsSettings, GlobalAgentInstructionsError>;
    readonly checkNativeOverlap: Effect.Effect<
      NativeInstructionOverlapReport,
      GlobalAgentInstructionsError
    >;
  }
>()("t3/globalAgentInstructions/GlobalAgentInstructionsService") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const snapshots = yield* GlobalRuleSnapshotStore.GlobalRuleSnapshotStore;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const writes = yield* Semaphore.make(1);

  const storageFailure = (cause: unknown) =>
    new GlobalAgentInstructionsError({
      code: "storage_error",
      message: cause instanceof Error ? cause.message : String(cause),
    });

  const upsertRule: GlobalAgentInstructionsService["Service"]["upsertRule"] = (input) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        let savedRule: GlobalAgentInstructionRule | undefined;
        const maxHistorical = yield* snapshots.maxVersionForId(input.id);
        const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
        const saved = yield* settings
          .updateGlobalAgentInstructions((current) =>
            Effect.gen(function* () {
              const existing = current.rules.find((rule) => rule.id === input.id);
              const contentChanged =
                existing === undefined ||
                existing.body !== input.body ||
                existing.scope !== input.scope;
              const version = contentChanged
                ? PositiveInt.make(Math.max(existing?.version ?? 0, maxHistorical) + 1)
                : existing.version;
              const nextRule: GlobalAgentInstructionRule = {
                id: input.id,
                title: input.title,
                version,
                scope: input.scope,
                enabled: input.enabled,
                body: input.body,
                updatedAt: now,
                ...(input.signal === undefined ? {} : { signal: input.signal }),
              };
              const nextRules =
                existing === undefined
                  ? [...current.rules, nextRule]
                  : current.rules.map((rule) => (rule.id === input.id ? nextRule : rule));
              const validation = validateGlobalAgentInstructionRules(nextRules);
              if (!validation.ok) {
                return yield* new GlobalAgentInstructionsError({
                  code: validation.code,
                  message: validation.message,
                });
              }
              savedRule = nextRule;
              return { rules: nextRules };
            }),
          )
          .pipe(
            Effect.mapError((err) =>
              isGlobalAgentInstructionsError(err) ? err : storageFailure(err),
            ),
          );
        if (savedRule !== undefined) {
          yield* snapshots.recordRuleSnapshot({
            id: savedRule.id,
            version: savedRule.version,
            scope: savedRule.scope,
            ruleDigest: computeGlobalRuleContentDigest(savedRule),
            body: savedRule.body,
            byteLength: utf8ByteLength(savedRule.body),
          });
        }
        return saved.globalAgentInstructions;
      }),
    );

  const deleteRule: GlobalAgentInstructionsService["Service"]["deleteRule"] = (input) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        // Record existing rule version BEFORE deleting so a snapshot failure cannot lose version history (R2-2).
        const preSettings = yield* settings.getSettings.pipe(Effect.mapError(storageFailure));
        const preExisting = preSettings.globalAgentInstructions.rules.find(
          (rule) => rule.id === input.id,
        );
        if (preExisting !== undefined) {
          yield* snapshots.recordRuleSnapshot({
            id: preExisting.id,
            version: preExisting.version,
            scope: preExisting.scope,
            ruleDigest: computeGlobalRuleContentDigest(preExisting),
            body: preExisting.body,
            byteLength: utf8ByteLength(preExisting.body),
          });
        }
        let deletedRule: GlobalAgentInstructionRule | undefined;
        const saved = yield* settings
          .updateGlobalAgentInstructions((current) =>
            Effect.gen(function* () {
              const existing = current.rules.find((rule) => rule.id === input.id);
              if (existing === undefined) {
                return yield* new GlobalAgentInstructionsError({
                  code: "not_found",
                  message: `Global instruction rule '${input.id}' was not found.`,
                });
              }
              deletedRule = existing;
              return { rules: current.rules.filter((rule) => rule.id !== input.id) };
            }),
          )
          .pipe(
            Effect.mapError((err) =>
              isGlobalAgentInstructionsError(err) ? err : storageFailure(err),
            ),
          );
        // Also record if a concurrent disk edit bumped the version between pre-read and delete.
        if (
          deletedRule !== undefined &&
          (preExisting === undefined || deletedRule.version > preExisting.version)
        ) {
          yield* snapshots
            .recordRuleSnapshot({
              id: deletedRule.id,
              version: deletedRule.version,
              scope: deletedRule.scope,
              ruleDigest: computeGlobalRuleContentDigest(deletedRule),
              body: deletedRule.body,
              byteLength: utf8ByteLength(deletedRule.body),
            })
            .pipe(Effect.ignore({ log: true }));
        }
        return saved.globalAgentInstructions;
      }),
    );

  const setRuleEnabled: GlobalAgentInstructionsService["Service"]["setRuleEnabled"] = (input) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const now = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
        const saved = yield* settings
          .updateGlobalAgentInstructions((current) =>
            Effect.gen(function* () {
              const existing = current.rules.find((rule) => rule.id === input.id);
              if (existing === undefined) {
                return yield* new GlobalAgentInstructionsError({
                  code: "not_found",
                  message: `Global instruction rule '${input.id}' was not found.`,
                });
              }
              const nextRules = current.rules.map((rule) =>
                rule.id === input.id ? { ...rule, enabled: input.enabled, updatedAt: now } : rule,
              );
              const validation = validateGlobalAgentInstructionRules(nextRules);
              if (!validation.ok) {
                return yield* new GlobalAgentInstructionsError({
                  code: validation.code,
                  message: validation.message,
                });
              }
              return { rules: nextRules };
            }),
          )
          .pipe(
            Effect.mapError((err) =>
              isGlobalAgentInstructionsError(err) ? err : storageFailure(err),
            ),
          );
        return saved.globalAgentInstructions;
      }),
    );

  const checkNativeOverlap: GlobalAgentInstructionsService["Service"]["checkNativeOverlap"] =
    Effect.gen(function* () {
      const current = yield* settings.getSettings.pipe(Effect.mapError(storageFailure));
      const rules = current.globalAgentInstructions.rules;
      const terms = collectOverlapTerms(rules);
      const checkedAt = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
      if (terms.length === 0) {
        return {
          checkedAt,
          findings: [],
          baselineConfounded: false,
          note: "No global agent instruction rules configured yet.",
        };
      }
      const homeDir = NodeOS.homedir();
      const findings: Array<NativeInstructionOverlapFinding> = [];
      for (const target of NATIVE_INSTRUCTION_FILES) {
        const filePath = path.join(homeDir, ...target.relativeParts);
        const contents = yield* fileSystem
          .readFileString(filePath)
          .pipe(Effect.orElseSucceed(() => null));
        if (contents === null) continue;
        const lower = contents.toLowerCase();
        const matched = terms.filter((term) => lower.includes(term));
        if (matched.length > 0) {
          findings.push({
            provider: target.provider,
            fileName: target.fileName,
            matchedTerms: matched.slice(0, 8),
          });
        }
      }
      const baselineConfounded = findings.length > 0;
      return {
        checkedAt,
        findings,
        baselineConfounded,
        note: baselineConfounded
          ? "Native user instruction files contain overlapping terms. Retire those copies (and any auto-trigger directive in installed skill descriptions) before trusting T3-only on/off or version cohort comparisons. T3 Code never edits user dotfiles automatically."
          : "No overlapping terms detected in standard Claude, Codex, or Gemini user instruction files. Remember that installed skill descriptions may still carry ambient guidance when a T3 rule is disabled.",
      };
    });

  return {
    upsertRule,
    deleteRule,
    setRuleEnabled,
    checkNativeOverlap,
  };
});

export const layer = Layer.effect(GlobalAgentInstructionsService, make);
