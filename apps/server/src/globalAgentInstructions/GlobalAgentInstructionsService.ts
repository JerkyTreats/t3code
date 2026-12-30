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
  type NativeSkillOverlapFinding,
  utf8ByteLength,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  computeGlobalRuleContentDigest,
  resolveEffectiveBundledSkillDigest,
  validateGlobalAgentInstructionRules,
} from "@t3tools/provider-core/server/globalAgentInstructions";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GlobalRuleSnapshotStore from "./GlobalRuleSnapshotStore.ts";

const isGlobalAgentInstructionsError = Schema.is(GlobalAgentInstructionsError);

export const NATIVE_INSTRUCTION_FILES = [
  { provider: "claude" as const, relativeParts: [".claude", "CLAUDE.md"], fileName: "CLAUDE.md" },
  { provider: "codex" as const, relativeParts: [".codex", "AGENTS.md"], fileName: "AGENTS.md" },
  { provider: "gemini" as const, relativeParts: [".gemini", "GEMINI.md"], fileName: "GEMINI.md" },
] as const;

export type NativeInstructionProvider = (typeof NATIVE_INSTRUCTION_FILES)[number]["provider"];

export function collectGlobalRuleOverlapTerms(
  rules: ReadonlyArray<Pick<GlobalAgentInstructionRule, "id" | "bundledSkillId">>,
): ReadonlyArray<string> {
  // Never include owner-only `signal` keywords so read/analytics APIs cannot leak them.
  const terms = new Set<string>();
  for (const rule of rules) {
    terms.add(rule.id.toLowerCase());
    if (rule.bundledSkillId !== undefined) {
      terms.add(rule.bundledSkillId.toLowerCase());
    }
    if (rule.id.includes("optima") || rule.bundledSkillId?.includes("optima")) {
      terms.add("optima");
    }
  }
  return [...terms];
}

export interface NativeInstructionScanResult {
  readonly findings: ReadonlyArray<NativeInstructionOverlapFinding>;
  /** True when a non-NotFound I/O or permission error prevented inspecting an instruction file. */
  readonly hasReadError: boolean;
}

/**
 * Read-only scan of native provider user-instruction files for overlapping terms.
 * Distinguishes `NotFound` from permission/I/O errors and supports per-provider + custom-home checks.
 */
export const scanNativeInstructionFiles = Effect.fn(
  "GlobalAgentInstructionsService.scanNativeInstructionFiles",
)(function* (
  fileSystem: FileSystem.FileSystem,
  path: Path.Path,
  terms: ReadonlyArray<string>,
  options?: {
    readonly homeDir?: string;
    readonly providerFilter?: NativeInstructionProvider;
    /** Explicit provider config dir override (e.g. CODEX_HOME, CLAUDE_CONFIG_DIR, GEMINI_HOME). */
    readonly customConfigDir?: string;
  },
): Effect.fn.Return<NativeInstructionScanResult> {
  if (terms.length === 0) return { findings: [], hasReadError: false };
  const homeDir = options?.homeDir ?? NodeOS.homedir();
  const targets =
    options?.providerFilter === undefined
      ? NATIVE_INSTRUCTION_FILES
      : NATIVE_INSTRUCTION_FILES.filter((entry) => entry.provider === options.providerFilter);
  const findings: Array<NativeInstructionOverlapFinding> = [];
  let hasReadError = false;
  for (const target of targets) {
    const filePath =
      options?.customConfigDir !== undefined && options.customConfigDir.trim().length > 0
        ? path.join(options.customConfigDir.trim(), target.fileName)
        : path.join(homeDir, ...target.relativeParts);
    const outcome = yield* fileSystem.readFileString(filePath).pipe(
      Effect.map((contents) => ({ kind: "ok" as const, contents })),
      Effect.catchTags({
        PlatformError: (err) =>
          err.reason._tag === "NotFound"
            ? Effect.succeed({ kind: "not_found" as const })
            : Effect.succeed({ kind: "error" as const }),
      }),
      Effect.catchCause(() => Effect.succeed({ kind: "error" as const })),
    );
    if (outcome.kind === "error") {
      hasReadError = true;
      continue;
    }
    if (outcome.kind === "not_found") continue;
    const lower = outcome.contents.toLowerCase();
    const matched = terms.filter((term) => lower.includes(term));
    if (matched.length > 0) {
      findings.push({
        provider: target.provider,
        fileName: target.fileName,
        matchedTerms: matched.slice(0, 8),
      });
    }
  }
  return { findings, hasReadError };
});

/**
 * Durable fork owner for mutating versioned `globalAgentInstructions` and checking native
 * provider instruction-file and skill overlap (strictly read-only).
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
  const providerRegistry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const writes = yield* Semaphore.make(1);

  const storageFailure = (cause: unknown) =>
    new GlobalAgentInstructionsError({
      code: "storage_error",
      message: cause instanceof Error ? cause.message : String(cause),
    });

  const snapshotInputForRule = (rule: GlobalAgentInstructionRule) => {
    const bundledSkillDigest = resolveEffectiveBundledSkillDigest(rule.bundledSkillId);
    return {
      id: rule.id,
      version: rule.version,
      scope: rule.scope,
      ruleDigest: computeGlobalRuleContentDigest(rule),
      body: rule.body,
      byteLength: utf8ByteLength(rule.body),
      ...(rule.bundledSkillId === undefined ? {} : { bundledSkillId: rule.bundledSkillId }),
      ...(bundledSkillDigest === undefined ? {} : { bundledSkillDigest }),
    };
  };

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
              // Older clients omit `bundledSkillId` (`undefined`): preserve existing attachment.
              // Passing `null` detaches explicitly; passing a slug attaches/updates.
              const nextBundledSkillId =
                input.bundledSkillId === undefined
                  ? existing?.bundledSkillId
                  : (input.bundledSkillId ?? undefined);
              // Older clients also omit `excludeTaskPromptKeywords` on delegation signals (#23).
              const nextSignal =
                input.signal === undefined
                  ? undefined
                  : input.signal.kind === "delegation" &&
                      input.signal.excludeTaskPromptKeywords === undefined &&
                      existing?.signal?.kind === "delegation" &&
                      existing.signal.excludeTaskPromptKeywords !== undefined
                    ? {
                        ...input.signal,
                        excludeTaskPromptKeywords: existing.signal.excludeTaskPromptKeywords,
                      }
                    : input.signal;
              const contentChanged =
                existing === undefined ||
                existing.body !== input.body ||
                existing.scope !== input.scope ||
                existing.bundledSkillId !== nextBundledSkillId;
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
                ...(nextBundledSkillId === undefined ? {} : { bundledSkillId: nextBundledSkillId }),
                ...(nextSignal === undefined ? {} : { signal: nextSignal }),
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
          yield* snapshots.recordRuleSnapshot(snapshotInputForRule(savedRule));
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
          yield* snapshots.recordRuleSnapshot(snapshotInputForRule(preExisting));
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
            .recordRuleSnapshot(snapshotInputForRule(deletedRule))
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
      const terms = collectGlobalRuleOverlapTerms(rules);
      const bundledSkillIds = new Set(
        rules
          .map((rule) => rule.bundledSkillId?.toLowerCase())
          .filter((id): id is string => id !== undefined),
      );
      const checkedAt = IsoDateTime.make(DateTime.formatIso(yield* DateTime.now));
      if (terms.length === 0) {
        return {
          checkedAt,
          findings: [],
          baselineConfounded: false,
          note: "No global agent instruction rules configured yet.",
        };
      }
      const fileScan = yield* scanNativeInstructionFiles(fileSystem, path, terms);
      const findings = [...fileScan.findings];

      // Inspect scanned provider skills via ProviderRegistry separately from `findings` so older
      // clients with the 3-literal provider union keep decoding cleanly (#25).
      const nativeSkillFindings: Array<NativeSkillOverlapFinding> = [];
      if (Option.isSome(providerRegistry) && bundledSkillIds.size > 0) {
        const providers = yield* providerRegistry.value.getProviders.pipe(
          Effect.orElseSucceed(() => []),
        );
        const seenSkillKey = new Set<string>();
        for (const provider of providers) {
          const allSkills = [
            ...provider.skills,
            ...(provider.workspaceSnapshots ?? []).flatMap((ws) => ws.skills),
          ];
          for (const skill of allSkills) {
            if (!skill.enabled) continue;
            const lowerName = skill.name.toLowerCase();
            if (!bundledSkillIds.has(lowerName)) continue;
            const dedupeKey = `${provider.driver}:${lowerName}`;
            if (seenSkillKey.has(dedupeKey)) continue;
            seenSkillKey.add(dedupeKey);
            nativeSkillFindings.push({
              provider: provider.driver,
              skillName: skill.name,
            });
          }
        }
      }

      const baselineConfounded = findings.length > 0 || nativeSkillFindings.length > 0;
      return {
        checkedAt,
        findings,
        ...(nativeSkillFindings.length === 0 ? {} : { nativeSkillFindings }),
        baselineConfounded,
        note: baselineConfounded
          ? "Native user instruction files or installed provider skills overlap with configured rules. Retire duplicate dotfile rules or disable overlapping native skills via project/provider `disabledSkills` settings before trusting unshadowed comparisons. T3 Code never edits user dotfiles automatically."
          : fileScan.hasReadError
            ? "Could not read one or more native user instruction files; overlap status is incomplete."
            : "No overlapping terms detected in standard native instruction files or scanned provider skills. Providers without skill scanning (such as Muse or Kiro) are stamped `unknown` on turns.",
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
