import { IsoDateTime, NonNegativeInt, PositiveInt, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  BundledSkillId,
  EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
  GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES,
  GlobalAgentInstructionsError,
  GlobalAgentRuleId,
  UNRESOLVED_BUNDLED_SKILL_DIGEST,
  utf8ByteLength,
  type AnalyticsThreadRef,
  type ExploratoryRate,
  type GlobalAgentInstructionRule,
  type GlobalAgentRuleAnalyticsQuery,
  type GlobalAgentRuleAnalyticsReport,
  type GlobalAgentRuleSignal,
  type GlobalRuleAnalyticsEntry,
  type GlobalRuleCohortMetrics,
  type GlobalRuleNativeShadowStatus,
  type NumericDistribution,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  IDLE_COMPACTION_TEXT,
  RUN_STOPPED_BY_USER_REASON,
} from "@t3tools/contracts/orchestrationV2";
import { listBundledSkillSummaries } from "@t3tools/provider-core/server/bundledSkills";
import {
  computeGlobalRuleContentDigest,
  isGlobalRuleRootEligible,
  resolveEffectiveBundledSkillDigest,
} from "@t3tools/provider-core/server/globalAgentInstructions";
import { readOnly } from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSettings from "../serverSettings.ts";
import * as UsageService from "../usage/UsageService.ts";
import { resolveModelAliases } from "../usage/usageAggregation.ts";
import { lookupRate, type RateTable } from "../usage/usagePricing.ts";
import * as BundledSkillsService from "./BundledSkillsService.ts";
import * as GlobalAgentInstructionsService from "./GlobalAgentInstructionsService.ts";
import * as GlobalRuleSnapshotStore from "./GlobalRuleSnapshotStore.ts";

const DEFAULT_WINDOW_DAYS = 30;
const LOW_SAMPLE_THREAD_THRESHOLD = 20;
const LOW_ACTIVITY_NOTE_MIN_THREADS = 50;
const MAX_SAMPLE_THREADS_PER_COHORT = 20;
const Z_95 = 1.959963984540054;

/**
 * Resolves model lineage family for cross-family comparison (Optima R8).
 * Prefers `executedModel`, maps explicit vendor/model patterns, and returns `"UNKNOWN"` when
 * only a gateway/router driver or `"auto"` is known.
 */
export function resolveModelLineageFamily(input: {
  readonly model: string | null | undefined;
  readonly executedModel?: string | null | undefined;
  readonly driver?: string | null | undefined;
}): string {
  const raw = (input.executedModel ?? input.model ?? "").trim().toLowerCase();
  if (raw.length === 0 || raw === "auto" || raw === "default") {
    if (input.driver === "claudeAgent") return "claude";
    if (input.driver === "codex") return "openai";
    return "UNKNOWN";
  }
  const normalized = raw.includes("/") ? (raw.split("/").at(-1) ?? raw) : raw;
  if (/claude|sonnet|opus|haiku|fable/.test(normalized)) return "claude";
  if (/gemini|neon|carbon|helium|hydrogen/.test(normalized)) return "gemini";
  if (/^gpt[-.]|^o[1345](?:$|[-.])|codex|astra|terra|luna|\bsol\b/.test(normalized)) {
    return "openai";
  }
  if (/deepseek/.test(normalized)) return "deepseek";
  if (/grok/.test(normalized)) return "grok";
  if (/qwen/.test(normalized)) return "qwen";
  if (/llama/.test(normalized)) return "llama";
  if (/mistral|codestral|devstral/.test(normalized)) return "mistral";
  if (/muse|ember/.test(normalized)) return "muse";
  if (/nemotron/.test(normalized)) return "nemotron";
  if (/mimo/.test(normalized)) return "mimo";
  if (/glm/.test(normalized)) return "glm";
  return "UNKNOWN";
}

export function isCrossFamilyDelegation(parentFamily: string, childFamily: string): boolean {
  if (parentFamily === "UNKNOWN" || childFamily === "UNKNOWN") return false;
  return parentFamily !== childFamily;
}

/** Exact Wilson score 95% interval (descriptive/exploratory only, never sequential testing). */
export function computeExploratoryRate(numerator: number, denominator: number): ExploratoryRate {
  const k = Math.max(0, Math.floor(numerator));
  const n = Math.max(0, Math.floor(denominator));
  if (n === 0) {
    return {
      status: "UNOBSERVED",
      numerator: NonNegativeInt.make(0),
      denominator: NonNegativeInt.make(0),
      rate: null,
      wilson95Low: null,
      wilson95High: null,
    };
  }
  const p = k / n;
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (Z_95 * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    status: n < LOW_SAMPLE_THREAD_THRESHOLD ? "LOW_SAMPLE" : "OBSERVED",
    numerator: NonNegativeInt.make(k),
    denominator: NonNegativeInt.make(n),
    rate: Number(p.toFixed(4)),
    wilson95Low: Number(Math.max(0, center - half).toFixed(4)),
    wilson95High: Number(Math.min(1, center + half).toFixed(4)),
  };
}

function quantile(sorted: ReadonlyArray<number>, q: number): number {
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

export function computeDistribution(values: ReadonlyArray<number>): NumericDistribution {
  const finite = values.filter((v) => Number.isFinite(v) && v >= 0).toSorted((a, b) => a - b);
  if (finite.length === 0) {
    return {
      count: NonNegativeInt.make(0),
      median: null,
      p25: null,
      p75: null,
      p90: null,
    };
  }
  const round = (v: number) => Number(v.toFixed(4));
  return {
    count: NonNegativeInt.make(finite.length),
    median: round(quantile(finite, 0.5)),
    p25: round(quantile(finite, 0.25)),
    p75: round(quantile(finite, 0.75)),
    p90: round(quantile(finite, 0.9)),
  };
}

export type AskSkipClassification = "none" | "ask" | "skip" | "ambiguous";

/**
 * Classifies user text against ask/skip literal keywords (Optima R6).
 *
 * Detects negated skips (e.g. "don't skip X") and reports `"ambiguous"` whenever both ask and
 * skip intent appear in the same text (e.g. "run Optima on design, skip Optima for diff").
 */
export function classifyUserAskSkipText(
  text: string,
  askKeywords: ReadonlyArray<string>,
  skipKeywords: ReadonlyArray<string>,
): AskSkipClassification {
  const lower = text.toLowerCase();
  const normalizedAsk = askKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  const normalizedSkip = skipKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean);

  let matchedSkip = false;
  let negatedSkip = false;
  for (const kw of normalizedSkip) {
    let from = 0;
    while (true) {
      const idx = lower.indexOf(kw, from);
      if (idx === -1) break;
      const before = lower.slice(Math.max(0, idx - 24), idx);
      // "don't skip X" / "do not skip X" / "never skip X" negates a skip phrase starting with "skip"
      if (kw.startsWith("skip") && /(?:don't|do not|dont|never|not)\s+$/.test(before)) {
        negatedSkip = true;
      } else {
        matchedSkip = true;
      }
      from = idx + kw.length;
    }
  }

  // Also check if an ask keyword occurs outside any matched skip substring.
  let strippedForAsk = lower;
  for (const kw of normalizedSkip) {
    if (!kw.startsWith("skip")) {
      strippedForAsk = strippedForAsk.split(kw).join(" ");
    } else {
      // Remove non-negated skip phrases so "skip optima" doesn't also trigger ask="optima".
      strippedForAsk = strippedForAsk.replaceAll(
        new RegExp(`(?<!(?:don't|do not|dont|never|not)\\s+)${escapeRegex(kw)}`, "g"),
        " ",
      );
    }
  }
  const matchedAsk = negatedSkip || normalizedAsk.some((kw) => strippedForAsk.includes(kw));

  if (matchedAsk && matchedSkip) return "ambiguous";
  if (matchedSkip) return "skip";
  if (matchedAsk) return "ask";
  return "none";
}

function escapeRegex(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extracts only the delegation title + opening prompt header (first 8 non-empty lines, capped at
 * 600 chars) so pasted proposal briefs mentioning other modes never trigger false matches or
 * false exclusions (F35b Blocker 1).
 */
export function extractDelegationPromptHeader(title: string, prompt: string): string {
  const openingLines = prompt
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 8)
    .join("\n")
    .slice(0, 600);
  return `${title.trim()}\n${openingLines}`.trim();
}

export function matchesDelegationTaskPrompt(
  title: string,
  prompt: string,
  includeKeywords: ReadonlyArray<string>,
  excludeKeywords: ReadonlyArray<string> = [],
): boolean {
  const header = extractDelegationPromptHeader(title, prompt).toLowerCase();
  const excluded = excludeKeywords.some((kw) => {
    const trimmed = kw.trim().toLowerCase();
    return trimmed.length > 0 && header.includes(trimmed);
  });
  if (excluded) return false;
  if (includeKeywords.length === 0) return true;
  return includeKeywords.some((kw) => {
    const trimmed = kw.trim().toLowerCase();
    return trimmed.length > 0 && header.includes(trimmed);
  });
}

interface ThreadRow {
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly defaultProvider: string;
  readonly payloadJson: string;
}

interface TurnRow {
  readonly turnId: string;
  readonly threadId: string;
  readonly providerThreadId: string;
  readonly providerSessionId: string | null;
  readonly runAttemptId: string | null;
  readonly ordinal: number;
  readonly status: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly payloadJson: string;
}

interface RunRow {
  readonly runId: string;
  readonly threadId: string;
  readonly ordinal: number;
  readonly provider: string;
  readonly status: string;
  readonly requestedAt: string;
  readonly completedAt: string | null;
  readonly payloadJson: string;
}

interface AttemptRow {
  readonly attemptId: string;
  readonly runId: string;
  readonly threadId: string;
  readonly providerThreadId: string;
  readonly providerTurnId: string | null;
  readonly nativeThreadId: string | null;
}

interface MessageRow {
  readonly messageId: string;
  readonly threadId: string;
  readonly runId: string | null;
  readonly role: string;
  readonly createdAt: string;
  readonly payloadJson: string;
}

interface SubagentRow {
  readonly subagentId: string;
  readonly threadId: string;
  readonly runId: string | null;
  readonly childThreadId: string | null;
  readonly driver: string | null;
  readonly status: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly payloadJson: string;
}

interface InterruptRow {
  readonly threadId: string;
  readonly runId: string | null;
  readonly updatedAt: string;
  readonly payloadJson: string;
}

interface LaunchedChildRow {
  readonly threadId: string;
  readonly parentThreadId: string;
  readonly defaultProvider: string;
  readonly model: string | null;
  readonly createdAt: string;
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export class GlobalAgentRuleAnalyticsService extends Context.Service<
  GlobalAgentRuleAnalyticsService,
  {
    readonly query: (
      input?: GlobalAgentRuleAnalyticsQuery,
    ) => Effect.Effect<GlobalAgentRuleAnalyticsReport, GlobalAgentInstructionsError>;
  }
>()("t3/globalAgentInstructions/GlobalAgentRuleAnalyticsService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const snapshotsService = yield* GlobalRuleSnapshotStore.GlobalRuleSnapshotStore;
  const instructionsService = yield* GlobalAgentInstructionsService.GlobalAgentInstructionsService;
  const bundledSkillsService = yield* Effect.serviceOption(
    BundledSkillsService.BundledSkillsService,
  );
  const usageService = yield* UsageService.UsageService;

  const queryError = (cause: unknown) =>
    new GlobalAgentInstructionsError({
      code: "storage_error",
      message: `Failed to compute global rule analytics: ${String(cause)}`,
    });

  const query: GlobalAgentRuleAnalyticsService["Service"]["query"] = Effect.fn(
    "GlobalAgentRuleAnalyticsService.query",
  )(function* (input = {}) {
    const windowDays = PositiveInt.make(input.windowDays ?? DEFAULT_WINDOW_DAYS);
    const nowUtc = yield* DateTime.now;
    const cutoffIso = DateTime.formatIso(DateTime.subtract(nowUtc, { days: windowDays }));

    const [settings, snapshots, nativeOverlap, rateTable, receiptSnapshot] = yield* Effect.all([
      settingsService.getSettings.pipe(Effect.mapError(queryError)),
      snapshotsService.readAll,
      instructionsService.checkNativeOverlap,
      usageService.readRates.pipe(Effect.catchCause(() => Effect.succeed<RateTable | null>(null))),
      Option.isSome(bundledSkillsService)
        ? bundledSkillsService.value.readReceipts
        : Effect.succeed({ recordingStartedAt: null, receipts: [] }),
    ]);

    const bundledSkills = listBundledSkillSummaries();
    const cutoffMs = Date.parse(cutoffIso);
    const receiptsByThread = new Map<
      string,
      Array<{
        readonly skillKey: string;
        readonly providerSessionId: string | null;
        readonly readAtMs: number;
      }>
    >();
    for (const receipt of receiptSnapshot.receipts) {
      const readAtMs = Date.parse(receipt.readAt);
      // Scope receipt attribution to the requested analytics window (#19).
      if (!Number.isFinite(readAtMs) || readAtMs < cutoffMs) continue;
      let list = receiptsByThread.get(receipt.threadId);
      if (list === undefined) {
        list = [];
        receiptsByThread.set(receipt.threadId, list);
      }
      list.push({
        skillKey: `${receipt.skillId}:${receipt.skillDigest}`,
        providerSessionId: receipt.providerSessionId,
        readAtMs,
      });
    }
    const recordingStartedAtMs =
      receiptSnapshot.recordingStartedAt === null
        ? null
        : Date.parse(receiptSnapshot.recordingStartedAt);

    const aliases = resolveModelAliases(settings.usageModelAliases);
    const configuredRules = settings.globalAgentInstructions.rules;
    const rulesById = new Map<string, GlobalAgentInstructionRule>(
      configuredRules.map((rule) => [rule.id, rule]),
    );

    const totalEnabledBytes = configuredRules
      .filter((rule) => rule.enabled)
      .reduce((sum, rule) => sum + utf8ByteLength(rule.body), 0);

    // Discover target rule ids BEFORE scanning SQLite so queries with zero rules do no DB work (#37).
    const allRuleIds = new Set<string>(configuredRules.map((rule) => rule.id));
    for (const snap of Object.values(snapshots.rulesByDigest)) {
      allRuleIds.add(snap.id);
    }
    const targetRuleIds = [...allRuleIds]
      .filter((id) => input.ruleId === undefined || id === input.ruleId)
      .toSorted((a, b) => a.localeCompare(b));

    const methodNotes = [
      "Primary unit is clean single-digest root threads with human user requests; scheduled turns, imported threads, dropped prompts, and skipped slash commands are excluded.",
      "Clean-thread cohorts have length/survivor bias (longer threads are more likely to span an edit and move to mixedHistoryThreads).",
      "Confidence intervals are exploratory Wilson 95% intervals for descriptive inspection, not sequential hypothesis tests. True recall is UNOBSERVED.",
      "Passive rule analytics are triage & operational telemetry only (trigger/ask/skip sit upstream of bundled SKILL.md bytes). Run paired evals/optima-review/ with --skill and --baseline to grade review quality.",
    ];

    if (targetRuleIds.length === 0) {
      return {
        generatedAt: IsoDateTime.make(DateTime.formatIso(nowUtc)),
        windowDays,
        totalEnabledBytes: NonNegativeInt.make(totalEnabledBytes),
        totalBudgetBytes: PositiveInt.make(GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES),
        bundledSkills: [...bundledSkills],
        nativeOverlap,
        methodNotes,
        rules: [],
      };
    }

    const instanceDriverById = new Map<string, string>(
      Object.entries(settings.providerInstances).map(([id, cfg]) => [id, cfg.driver]),
    );
    const resolveDriverKind = (providerOrInstanceId: string | null): string | null => {
      if (providerOrInstanceId === null) return null;
      return instanceDriverById.get(providerOrInstanceId) ?? providerOrInstanceId;
    };

    // First find threads with in-window globalRuleProvenance turns (readOnly SQLite connection).
    const inWindowThreadRows = yield* sql<{ readonly threadId: string }>`
      SELECT DISTINCT turn.thread_id AS "threadId"
      FROM orchestration_v2_projection_provider_turns AS turn
      JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = turn.thread_id
      WHERE thread.deleted_at IS NULL
        AND COALESCE(turn.started_at, turn.completed_at) >= ${cutoffIso}
        AND json_extract(turn.payload_json, '$.globalRuleProvenance') IS NOT NULL
    `.pipe(readOnly, Effect.mapError(queryError));

    const observedThreadIds = inWindowThreadRows.map((row) => row.threadId);

    // Load FULL turn history for observed threads so session purity checks see pre-cutoff turns (#25).
    const [
      provenanceTurns,
      threads,
      runs,
      attempts,
      messages,
      subagents,
      interrupts,
      launchedChildren,
    ] =
      observedThreadIds.length === 0
        ? [[], [], [], [], [], [], [], []]
        : yield* Effect.all([
            sql<TurnRow>`
              SELECT
                t.provider_turn_id AS "turnId",
                t.thread_id AS "threadId",
                t.provider_thread_id AS "providerThreadId",
                pt.provider_session_id AS "providerSessionId",
                t.run_attempt_id AS "runAttemptId",
                t.ordinal AS "ordinal",
                t.status AS "status",
                t.started_at AS "startedAt",
                t.completed_at AS "completedAt",
                t.payload_json AS "payloadJson"
              FROM orchestration_v2_projection_provider_turns AS t
              LEFT JOIN orchestration_v2_projection_provider_threads AS pt
                ON pt.provider_thread_id = t.provider_thread_id
              WHERE t.thread_id IN ${sql.in(observedThreadIds)}
              ORDER BY t.thread_id, COALESCE(t.started_at, t.completed_at) ASC, t.ordinal ASC
            `.pipe(readOnly, Effect.mapError(queryError)),
            sql<ThreadRow>`
              SELECT
                thread_id AS "threadId",
                title AS "title",
                updated_at AS "updatedAt",
                default_provider AS "defaultProvider",
                payload_json AS "payloadJson"
              FROM orchestration_v2_projection_threads
              WHERE deleted_at IS NULL
                AND thread_id IN ${sql.in(observedThreadIds)}
            `.pipe(readOnly, Effect.mapError(queryError)),
            sql<RunRow>`
              SELECT
                run_id AS "runId",
                thread_id AS "threadId",
                ordinal AS "ordinal",
                provider AS "provider",
                status AS "status",
                requested_at AS "requestedAt",
                completed_at AS "completedAt",
                payload_json AS "payloadJson"
              FROM orchestration_v2_projection_runs
              WHERE thread_id IN ${sql.in(observedThreadIds)}
              ORDER BY thread_id, ordinal ASC
            `.pipe(readOnly, Effect.mapError(queryError)),
            sql<AttemptRow>`
              SELECT
                attempt_id AS "attemptId",
                run_id AS "runId",
                thread_id AS "threadId",
                provider_thread_id AS "providerThreadId",
                provider_turn_id AS "providerTurnId",
                json_extract(payload_json, '$.nativeThreadId') AS "nativeThreadId"
              FROM orchestration_v2_projection_run_attempts
              WHERE thread_id IN ${sql.in(observedThreadIds)}
            `.pipe(readOnly, Effect.mapError(queryError)),
            sql<MessageRow>`
              SELECT
                message_id AS "messageId",
                thread_id AS "threadId",
                run_id AS "runId",
                role AS "role",
                created_at AS "createdAt",
                payload_json AS "payloadJson"
              FROM orchestration_v2_projection_messages
              WHERE thread_id IN ${sql.in(observedThreadIds)}
                AND role = 'user'
              ORDER BY thread_id, created_at ASC, message_id ASC
            `.pipe(readOnly, Effect.mapError(queryError)),
            sql<SubagentRow>`
              SELECT
                subagent_id AS "subagentId",
                thread_id AS "threadId",
                run_id AS "runId",
                child_thread_id AS "childThreadId",
                COALESCE(driver, provider) AS "driver",
                status AS "status",
                started_at AS "startedAt",
                completed_at AS "completedAt",
                payload_json AS "payloadJson"
              FROM orchestration_v2_projection_subagents
              WHERE origin = 'app_owned'
                AND thread_id IN ${sql.in(observedThreadIds)}
            `.pipe(readOnly, Effect.mapError(queryError)),
            sql<InterruptRow>`
              SELECT
                thread_id AS "threadId",
                run_id AS "runId",
                updated_at AS "updatedAt",
                payload_json AS "payloadJson"
              FROM orchestration_v2_projection_turn_items
              WHERE type = 'run_interrupt_request'
                AND thread_id IN ${sql.in(observedThreadIds)}
            `.pipe(readOnly, Effect.mapError(queryError)),
            sql<LaunchedChildRow>`
              SELECT
                thread_id AS "threadId",
                json_extract(payload_json, '$.launchedFrom.threadId') AS "parentThreadId",
                default_provider AS "defaultProvider",
                json_extract(payload_json, '$.modelSelection.model') AS "model",
                created_at AS "createdAt"
              FROM orchestration_v2_projection_threads
              WHERE deleted_at IS NULL
                AND created_at >= ${cutoffIso}
                AND json_extract(payload_json, '$.launchedFrom.threadId') IN ${sql.in(observedThreadIds)}
            `.pipe(readOnly, Effect.mapError(queryError)),
          ]);

    const childThreadIds = [
      ...new Set(
        subagents.flatMap((row) => (row.childThreadId === null ? [] : [row.childThreadId])),
      ),
    ];
    const childTurns =
      childThreadIds.length === 0
        ? []
        : yield* sql<TurnRow>`
            SELECT
              provider_turn_id AS "turnId",
              thread_id AS "threadId",
              provider_thread_id AS "providerThreadId",
              run_attempt_id AS "runAttemptId",
              ordinal AS "ordinal",
              status AS "status",
              started_at AS "startedAt",
              completed_at AS "completedAt",
              payload_json AS "payloadJson"
            FROM orchestration_v2_projection_provider_turns
            WHERE thread_id IN ${sql.in(childThreadIds)}
          `.pipe(readOnly, Effect.mapError(queryError));

    const childTurnsByThread = Map.groupBy(childTurns, (row) => row.threadId);
    const runsByThread = Map.groupBy(runs, (row) => row.threadId);
    const attemptsById = new Map(attempts.map((row) => [row.attemptId, row]));
    const attemptsByTurnId = Map.groupBy(
      attempts.filter((row) => row.providerTurnId !== null),
      (row) => row.providerTurnId!,
    );
    const messagesByThread = Map.groupBy(messages, (row) => row.threadId);
    const subagentsByThread = Map.groupBy(subagents, (row) => row.threadId);
    const interruptsByThread = Map.groupBy(interrupts, (row) => row.threadId);
    const launchedByParent = Map.groupBy(launchedChildren, (row) => row.parentThreadId);
    const turnsByThread = Map.groupBy(provenanceTurns, (row) => row.threadId);

    // Pre-parse thread eligibility and human-root filtering.
    const eligibleThreads = new Map<
      string,
      {
        readonly row: ThreadRow;
        readonly rootEligible: boolean;
        readonly imported: boolean;
        readonly model: string | null;
      }
    >();
    for (const row of threads) {
      const parsed = safeJsonParse(row.payloadJson);
      if (parsed === null) continue;
      const lineage = parsed.lineage as
        | {
            readonly parentThreadId: ThreadId | null;
            readonly relationshipToParent: "fork" | "subagent" | null;
            readonly rootThreadId: ThreadId;
            readonly sideChat?: boolean;
            readonly workflowStep?: boolean;
          }
        | undefined;
      if (lineage === undefined) continue;
      const rootEligible = isGlobalRuleRootEligible({
        lineage,
        delegatedFrom: (parsed.delegatedFrom as never) ?? undefined,
        workflowRun: (parsed.workflowRun as never) ?? undefined,
        launchedFrom: (parsed.launchedFrom as never) ?? undefined,
        createdBy: (parsed.createdBy as "user" | "agent" | "system") ?? "user",
        creationSource: (parsed.creationSource as never) ?? "client",
      });
      const imported =
        row.threadId.startsWith("import:") ||
        row.threadId.startsWith("thread:import:") ||
        parsed.historyOrigin != null;
      const modelSelection = parsed.modelSelection as { readonly model?: string } | undefined;
      eligibleThreads.set(row.threadId, {
        row,
        rootEligible,
        imported,
        model: typeof modelSelection?.model === "string" ? modelSelection.model : null,
      });
    }

    const estimateTurnCostUsd = (
      _driver: string | null,
      model: string | null,
      usage: {
        readonly inputTokens: number;
        readonly cachedInputTokens?: number;
        readonly cacheCreationTokens?: number;
        readonly outputTokens: number;
      },
    ): number | null => {
      if (rateTable === null || model === null) return null;
      const canonical = aliases.get(model) ?? model;
      const rates = lookupRate(rateTable, canonical);
      if (rates === null) return null;
      // providerRuntime.ts:56 defines inputTokens as inclusive of both cache reads and cache writes (#35).
      const cached = usage.cachedInputTokens ?? 0;
      const cacheWrite = usage.cacheCreationTokens ?? 0;
      const uncachedInput = Math.max(0, usage.inputTokens - cached - cacheWrite);
      const output = usage.outputTokens;
      const cacheReadRate = rates.cacheReadCostPerToken ?? rates.inputCostPerToken;
      return (
        uncachedInput * rates.inputCostPerToken +
        cached * cacheReadRate +
        cacheWrite * rates.cacheCreationCostPerToken +
        output * rates.outputCostPerToken
      );
    };

    const ruleEntries: Array<GlobalRuleAnalyticsEntry> = [];

    for (const ruleId of targetRuleIds) {
      const currentRule = rulesById.get(ruleId);
      const signal: GlobalAgentRuleSignal = currentRule?.signal ?? { kind: "none" };
      const currentDigest =
        currentRule === undefined ? null : computeGlobalRuleContentDigest(currentRule);
      const currentBundledSkillId = currentRule?.bundledSkillId ?? null;
      const currentBundledSkillDigest =
        currentRule?.bundledSkillId === undefined
          ? null
          : (resolveEffectiveBundledSkillDigest(currentRule.bundledSkillId) ?? null);
      const currentBundledSkillUnresolved =
        currentBundledSkillId !== null &&
        currentBundledSkillDigest === UNRESOLVED_BUNDLED_SKILL_DIGEST;
      const currentByteLength = currentRule === undefined ? 0 : utf8ByteLength(currentRule.body);
      const byteBudgetShare =
        currentRule?.enabled === true
          ? Number((currentByteLength / GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES).toFixed(4))
          : 0;

      interface CohortAccumulator {
        readonly ruleDigest: string;
        readonly versions: Set<number>;
        readonly scope: "root-only" | "all";
        readonly byteLength: number;
        bundledSkillId: BundledSkillId | null;
        bundledSkillDigest: string | null;
        firstSeenAt: IsoDateTime | null;
        cleanThreads: number;
        requestSegments: number;
        readonly modelFamilyBreakdown: Map<string, number>;
        readonly driverBreakdown: Map<string, number>;
        shadowClean: number;
        shadowShadowed: number;
        shadowUnknown: number;
        bundledSkillLoadedThreads: number;
        bundledSkillLoadedAmongTriggeredNum: number;
        bundledSkillTriggeredEligibleDenom: number;
        autoMatchThreads: number;
        directManualAskThreads: number;
        laterManualAskThreads: number;
        ambiguousAskSkipThreads: number;
        explicitSkipThreads: number;
        userStopDuringChildThreads: number;
        childCancelledThreads: number;
        rolledBackThreads: number;
        misroutedLaunchThreads: number;
        matchedDelegations: number;
        remoteUsageUnobserved: number;
        turnsWithTokenUsage: number;
        totalChildTurnsMeasured: number;
        readonly childTurnCounts: Array<number>;
        readonly durationSeconds: Array<number>;
        readonly totalTokens: Array<number>;
        readonly estimatedUsd: Array<number>;
        readonly sampleThreads: Array<AnalyticsThreadRef>;
      }

      const cohorts = new Map<string, CohortAccumulator>();
      let mixedHistoryThreads = 0;
      let deferredReloadTurns = 0;

      const getCohort = (
        ruleDigest: string,
        scope: "root-only" | "all",
        byteLength: number,
        version: number,
        bundledSkillId?: BundledSkillId,
        bundledSkillDigest?: string,
        observedIso?: string,
      ): CohortAccumulator => {
        let acc = cohorts.get(ruleDigest);
        if (acc === undefined) {
          const snap = snapshots.rulesByDigest[ruleDigest];
          acc = {
            ruleDigest,
            versions: new Set(snap?.versions ?? [version]),
            scope: snap?.scope ?? scope,
            byteLength: snap?.byteLength ?? byteLength,
            bundledSkillId: snap?.bundledSkillId ?? bundledSkillId ?? null,
            bundledSkillDigest: snap?.bundledSkillDigest ?? bundledSkillDigest ?? null,
            firstSeenAt:
              snap?.firstSeenAt ??
              (observedIso && observedIso.length > 0 ? IsoDateTime.make(observedIso) : null),
            cleanThreads: 0,
            requestSegments: 0,
            modelFamilyBreakdown: new Map(),
            driverBreakdown: new Map(),
            shadowClean: 0,
            shadowShadowed: 0,
            shadowUnknown: 0,
            bundledSkillLoadedThreads: 0,
            bundledSkillLoadedAmongTriggeredNum: 0,
            bundledSkillTriggeredEligibleDenom: 0,
            autoMatchThreads: 0,
            directManualAskThreads: 0,
            laterManualAskThreads: 0,
            ambiguousAskSkipThreads: 0,
            explicitSkipThreads: 0,
            userStopDuringChildThreads: 0,
            childCancelledThreads: 0,
            rolledBackThreads: 0,
            misroutedLaunchThreads: 0,
            matchedDelegations: 0,
            remoteUsageUnobserved: 0,
            turnsWithTokenUsage: 0,
            totalChildTurnsMeasured: 0,
            childTurnCounts: [],
            durationSeconds: [],
            totalTokens: [],
            estimatedUsd: [],
            sampleThreads: [],
          };
          cohorts.set(ruleDigest, acc);
        } else {
          acc.versions.add(version);
          if (acc.bundledSkillId === null && bundledSkillId !== undefined) {
            acc.bundledSkillId = bundledSkillId;
          }
          if (acc.bundledSkillDigest === null && bundledSkillDigest !== undefined) {
            acc.bundledSkillDigest = bundledSkillDigest;
          }
          if (
            observedIso &&
            observedIso.length > 0 &&
            (acc.firstSeenAt === null || observedIso < acc.firstSeenAt)
          ) {
            acc.firstSeenAt = IsoDateTime.make(observedIso);
          }
        }
        return acc;
      };

      const addSample = (
        acc: CohortAccumulator,
        threadRow: ThreadRow,
        bucket: AnalyticsThreadRef["bucket"],
      ) => {
        if (acc.sampleThreads.length >= MAX_SAMPLE_THREADS_PER_COHORT) return;
        if (
          acc.sampleThreads.some(
            (entry) => entry.threadId === threadRow.threadId && entry.bucket === bucket,
          )
        ) {
          return;
        }
        acc.sampleThreads.push({
          threadId: ThreadId.make(threadRow.threadId),
          title: threadRow.title,
          updatedAt: IsoDateTime.make(threadRow.updatedAt),
          bucket,
        });
      };

      for (const [threadId, threadTurns] of turnsByThread) {
        const meta = eligibleThreads.get(threadId);
        // Primary denominator is human root threads (#28): exclude imported & non-root threads.
        if (meta === undefined || meta.imported || !meta.rootEligible) continue;
        const threadRuns = runsByThread.get(threadId) ?? [];
        const threadMessages = messagesByThread.get(threadId) ?? [];
        const threadSubagents = subagentsByThread.get(threadId) ?? [];
        const threadInterrupts = interruptsByThread.get(threadId) ?? [];
        const threadLaunches = launchedByParent.get(threadId) ?? [];

        const runById = new Map(threadRuns.map((run) => [run.runId, run]));
        const messageById = new Map(threadMessages.map((msg) => [msg.messageId, msg]));

        // Per-native-session cohort purity across full session history, including pre-cutoff turns (#25, #26).
        interface SessionAccumulator {
          readonly allDigests: Set<string>;
          readonly inWindowRuleDigests: Set<string>;
          readonly providerSessionIds: Set<string>;
          hasUnresolvedSnapshot: boolean;
          hasInWindowRuleExposure: boolean;
          hasShadowedTurn: boolean;
          hasUnknownShadowTurn: boolean;
          earliestInWindowTurnIso: string | null;
          latestInWindowTurnIso: string | null;
          ruleMeta:
            | {
                readonly digest: string;
                readonly scope: "root-only" | "all";
                readonly byteLength: number;
                readonly version: number;
                readonly bundledSkillId?: BundledSkillId;
                readonly bundledSkillDigest?: string;
              }
            | undefined;
          readonly activeRunIds: Set<string>;
        }
        const sessions = new Map<string, SessionAccumulator>();
        const runLineageById = new Map<
          string,
          {
            readonly driver: string | null;
            readonly model: string | null;
            readonly executedModel: string | null;
          }
        >();
        let latestInWindowDriver: string | null = resolveDriverKind(meta.row.defaultProvider);
        let latestInWindowModel: string | null = meta.model;
        let latestInWindowExecutedModel: string | null = null;

        for (const turn of threadTurns) {
          const payload = safeJsonParse(turn.payloadJson);
          if (payload === null) continue;
          if (payload.promptDropped === true || payload.contextDeferred === true) continue;

          // Join both the originating attempt AND any steered attempts sharing this providerTurnId (#31).
          const turnAttempts: Array<AttemptRow> = [];
          if (turn.runAttemptId !== null) {
            const primary = attemptsById.get(turn.runAttemptId);
            if (primary !== undefined) turnAttempts.push(primary);
          }
          for (const steered of attemptsByTurnId.get(turn.turnId) ?? []) {
            if (!turnAttempts.some((existing) => existing.attemptId === steered.attemptId)) {
              turnAttempts.push(steered);
            }
          }

          // Exclude turns whose associated runs are exclusively scheduled or idle-compaction turns (R2).
          const eligibleTurnRuns: Array<RunRow> = [];
          let hasAnyAssociatedRun = false;
          for (const att of turnAttempts) {
            const run = runById.get(att.runId);
            if (run === undefined) continue;
            hasAnyAssociatedRun = true;
            const runPayload = safeJsonParse(run.payloadJson);
            const userMsgId =
              typeof runPayload?.userMessageId === "string" ? runPayload.userMessageId : null;
            const userMsg = userMsgId === null ? undefined : messageById.get(userMsgId);
            const userMsgPayload =
              userMsg === undefined ? null : safeJsonParse(userMsg.payloadJson);
            if (userMsgPayload?.scheduledTaskId != null) continue;
            if (
              typeof userMsgPayload?.text === "string" &&
              userMsgPayload.text.trim().toLowerCase() === IDLE_COMPACTION_TEXT
            ) {
              continue;
            }
            eligibleTurnRuns.push(run);
          }
          if (hasAnyAssociatedRun && eligibleTurnRuns.length === 0) continue;

          const nativeThreadRef = payload.nativeThreadRef as
            | { readonly nativeId?: string }
            | undefined;
          const nativeTurnRef = payload.nativeTurnRef as { readonly driver?: string } | undefined;
          const sessionKey =
            (typeof nativeThreadRef?.nativeId === "string"
              ? nativeThreadRef.nativeId
              : undefined) ??
            turnAttempts.find((att) => att.nativeThreadId !== null)?.nativeThreadId ??
            turn.providerThreadId;
          let sessionAcc = sessions.get(sessionKey);
          if (sessionAcc === undefined) {
            sessionAcc = {
              allDigests: new Set(),
              inWindowRuleDigests: new Set(),
              providerSessionIds: new Set(),
              hasUnresolvedSnapshot: false,
              hasInWindowRuleExposure: false,
              hasShadowedTurn: false,
              hasUnknownShadowTurn: false,
              earliestInWindowTurnIso: null,
              latestInWindowTurnIso: null,
              ruleMeta: undefined,
              activeRunIds: new Set(),
            };
            sessions.set(sessionKey, sessionAcc);
          }

          const prov = payload.globalRuleProvenance as
            | {
                readonly bundleDigest?: string;
                readonly delivery?: string;
                readonly nativeShadowStatus?: GlobalRuleNativeShadowStatus;
              }
            | undefined;
          // Pre-feature / unrecorded historical turns in the same native session break session purity (R2-12).
          if (prov === undefined || typeof prov.bundleDigest !== "string") {
            sessionAcc.hasUnresolvedSnapshot = true;
            continue;
          }
          if (prov.delivery === "skipped_command" || prov.delivery === "not_landed") continue;

          const turnTimestamp = turn.startedAt ?? turn.completedAt ?? "";
          const inWindow = turnTimestamp >= cutoffIso;

          // Resolve snapshot safely via own-property check (#9): unresolved non-empty digest is NOT "absent".
          const isEmptyBundle = prov.bundleDigest === EMPTY_GLOBAL_RULE_BUNDLE_DIGEST;
          const bundle = Object.hasOwn(snapshots.bundlesByDigest, prov.bundleDigest)
            ? snapshots.bundlesByDigest[prov.bundleDigest]
            : undefined;

          if (!isEmptyBundle && bundle === undefined) {
            sessionAcc.hasUnresolvedSnapshot = true;
            continue;
          }

          const ruleEntry = isEmptyBundle
            ? undefined
            : bundle?.rules.find((entry) => entry.id === ruleId);
          sessionAcc.allDigests.add(ruleEntry?.ruleDigest ?? EMPTY_GLOBAL_RULE_BUNDLE_DIGEST);

          // Charge deferred reloads only when this specific rule is active in the deferred turn (#30).
          if (inWindow && prov.delivery === "deferred_reload" && ruleEntry !== undefined) {
            deferredReloadTurns += 1;
          }

          if (inWindow && ruleEntry !== undefined) {
            sessionAcc.hasInWindowRuleExposure = true;
            sessionAcc.inWindowRuleDigests.add(ruleEntry.ruleDigest);
            if (turn.providerSessionId !== null) {
              sessionAcc.providerSessionIds.add(turn.providerSessionId);
            }
            if (prov.nativeShadowStatus === "shadowed") {
              sessionAcc.hasShadowedTurn = true;
            } else if (prov.nativeShadowStatus !== "clean") {
              sessionAcc.hasUnknownShadowTurn = true;
            }
            if (turnTimestamp.length > 0) {
              if (
                sessionAcc.earliestInWindowTurnIso === null ||
                turnTimestamp < sessionAcc.earliestInWindowTurnIso
              ) {
                sessionAcc.earliestInWindowTurnIso = turnTimestamp;
              }
              if (
                sessionAcc.latestInWindowTurnIso === null ||
                turnTimestamp > sessionAcc.latestInWindowTurnIso
              ) {
                sessionAcc.latestInWindowTurnIso = turnTimestamp;
              }
            }
            sessionAcc.ruleMeta = {
              digest: ruleEntry.ruleDigest,
              scope: ruleEntry.scope,
              byteLength: ruleEntry.byteLength,
              version: ruleEntry.version,
              ...(ruleEntry.bundledSkillId === undefined
                ? {}
                : { bundledSkillId: ruleEntry.bundledSkillId }),
              ...(ruleEntry.bundledSkillDigest === undefined
                ? {}
                : { bundledSkillDigest: ruleEntry.bundledSkillDigest }),
            };
            const turnExecutedModel = typeof payload.model === "string" ? payload.model : null;
            const turnDriver =
              typeof nativeTurnRef?.driver === "string" ? nativeTurnRef.driver : null;
            for (const run of eligibleTurnRuns) {
              sessionAcc.activeRunIds.add(run.runId);
              const runPayload = safeJsonParse(run.payloadJson);
              const runModelSelection = runPayload?.modelSelection as
                | { readonly model?: string }
                | undefined;
              const runDriver = turnDriver ?? resolveDriverKind(run.provider);
              const runModel =
                typeof runModelSelection?.model === "string" ? runModelSelection.model : meta.model;
              runLineageById.set(run.runId, {
                driver: runDriver,
                model: runModel,
                executedModel: turnExecutedModel,
              });
              latestInWindowDriver = runDriver;
              latestInWindowModel = runModel;
              if (turnExecutedModel !== null) latestInWindowExecutedModel = turnExecutedModel;
            }
          }
        }

        const exposedSessions = [...sessions.values()].filter((s) => s.hasInWindowRuleExposure);
        if (exposedSessions.length === 0) continue;

        // Check purity only on sessions exposed in-window (#25, #26): pre-cutoff unrelated sessions
        // do not disqualify a newer clean session, while a pre-cutoff turn in the SAME session does.
        const anyExposedSessionMixedOrUnresolved = exposedSessions.some(
          (s) => s.hasUnresolvedSnapshot || s.allDigests.size > 1,
        );
        const distinctCleanDigests = new Set(
          exposedSessions.flatMap((s) => [...s.inWindowRuleDigests]),
        );
        if (anyExposedSessionMixedOrUnresolved || distinctCleanDigests.size !== 1) {
          mixedHistoryThreads += 1;
          continue;
        }

        const ruleMeta = exposedSessions.find((s) => s.ruleMeta !== undefined)?.ruleMeta;
        if (ruleMeta === undefined) continue;
        const activeRunIdsForRule = new Set<string>();
        for (const s of exposedSessions) {
          for (const runId of s.activeRunIds) activeRunIdsForRule.add(runId);
        }

        // Build user request segments (E1, E2, R7, #32): each human user turn starts a segment;
        // agent/provider wakes join it, while `senderThreadId` or `linkedSender` breaks it.
        interface RequestSegment {
          readonly runIds: Set<string>;
          readonly userTexts: Array<string>;
          readonly fromOtherThread: boolean;
          minTimeMs: number;
          maxTimeMs: number;
        }
        const segments: Array<RequestSegment> = [];
        const messagesByRun = Map.groupBy(
          threadMessages.filter((msg) => msg.runId !== null),
          (msg) => msg.runId!,
        );

        for (const run of threadRuns) {
          if (!activeRunIdsForRule.has(run.runId)) continue;
          const runMsgs = messagesByRun.get(run.runId) ?? [];
          const runPayload = safeJsonParse(run.payloadJson);
          const openingId =
            typeof runPayload?.userMessageId === "string" ? runPayload.userMessageId : null;
          const openingMsg = openingId === null ? undefined : messageById.get(openingId);
          const openingPayload =
            openingMsg === undefined ? null : safeJsonParse(openingMsg.payloadJson);
          const createdBy = openingPayload?.createdBy;
          const hasExternalSender =
            openingPayload?.senderThreadId != null || openingPayload?.linkedSender != null;
          const isScheduled = openingPayload?.scheduledTaskId != null;
          if (isScheduled) continue;

          const runStartMs = Date.parse(run.requestedAt);
          const runEndMs =
            run.completedAt !== null ? Date.parse(run.completedAt) : DateTime.toEpochMillis(nowUtc);
          const humanTexts = runMsgs.flatMap((msg) => {
            const p = safeJsonParse(msg.payloadJson);
            if (p === null) return [];
            if (
              p.createdBy !== "user" ||
              p.scheduledTaskId != null ||
              p.senderThreadId != null ||
              p.linkedSender != null
            ) {
              return [];
            }
            return typeof p.text === "string" ? [p.text] : [];
          });

          if (createdBy === "user" && !hasExternalSender) {
            segments.push({
              runIds: new Set([run.runId]),
              userTexts: humanTexts,
              fromOtherThread: false,
              minTimeMs: Number.isFinite(runStartMs) ? runStartMs : 0,
              maxTimeMs: Number.isFinite(runEndMs) ? runEndMs : Number.MAX_SAFE_INTEGER,
            });
          } else if (hasExternalSender) {
            // R7 & #32: inter-thread / linked-agent sends never credit human auto-triggers.
            segments.push({
              runIds: new Set([run.runId]),
              userTexts: [],
              fromOtherThread: true,
              minTimeMs: Number.isFinite(runStartMs) ? runStartMs : 0,
              maxTimeMs: Number.isFinite(runEndMs) ? runEndMs : Number.MAX_SAFE_INTEGER,
            });
          } else {
            const currentSegment = segments.at(-1);
            if (currentSegment !== undefined && !currentSegment.fromOtherThread) {
              currentSegment.runIds.add(run.runId);
              currentSegment.userTexts.push(...humanTexts);
              if (Number.isFinite(runEndMs) && runEndMs > currentSegment.maxTimeMs) {
                currentSegment.maxTimeMs = runEndMs;
              }
            }
          }
        }

        const humanSegments = segments.filter((segment) => !segment.fromOtherThread);
        // Require at least one human request segment before counting thread in denominator (#28).
        if (humanSegments.length === 0) continue;

        const earliestObservedIso = exposedSessions
          .map((s) => s.earliestInWindowTurnIso)
          .filter((iso): iso is string => iso !== null)
          .toSorted()[0];
        const latestObservedIso = exposedSessions
          .map((s) => s.latestInWindowTurnIso)
          .filter((iso): iso is string => iso !== null)
          .toSorted()
          .at(-1);

        const cohort = getCohort(
          ruleMeta.digest,
          ruleMeta.scope,
          ruleMeta.byteLength,
          ruleMeta.version,
          ruleMeta.bundledSkillId,
          ruleMeta.bundledSkillDigest,
          earliestObservedIso,
        );
        cohort.cleanThreads += 1;
        cohort.requestSegments += humanSegments.length;

        // Aggregate immutable turn-time shadow provenance for this thread.
        const anyShadowed = exposedSessions.some((s) => s.hasShadowedTurn);
        const anyUnknownShadow = exposedSessions.some((s) => s.hasUnknownShadowTurn);
        if (anyShadowed) {
          cohort.shadowShadowed += 1;
        } else if (anyUnknownShadow) {
          cohort.shadowUnknown += 1;
        } else {
          cohort.shadowClean += 1;
        }

        const expectedSkillKey =
          cohort.bundledSkillId !== null &&
          cohort.bundledSkillDigest !== null &&
          cohort.bundledSkillDigest !== UNRESOLVED_BUNDLED_SKILL_DIGEST
            ? `${cohort.bundledSkillId}:${cohort.bundledSkillDigest}`
            : null;
        // Match receipts within the reporting window AND belonging to the exposed session(s) (#19).
        const exposedSessionIds = new Set(
          exposedSessions.flatMap((s) => [...s.providerSessionIds]),
        );
        const earliestExposedMs =
          earliestObservedIso !== undefined ? Date.parse(earliestObservedIso) : Number.NaN;
        const latestExposedMs =
          latestObservedIso !== undefined ? Date.parse(latestObservedIso) : Number.NaN;
        const threadLoadedBundledSkill =
          expectedSkillKey !== null &&
          (receiptsByThread.get(threadId) ?? []).some((receipt) => {
            if (receipt.skillKey !== expectedSkillKey) return false;
            if (
              exposedSessionIds.size > 0 &&
              receipt.providerSessionId !== null &&
              !exposedSessionIds.has(receipt.providerSessionId)
            ) {
              return false;
            }
            if (
              Number.isFinite(earliestExposedMs) &&
              receipt.readAtMs < earliestExposedMs - 60_000
            ) {
              return false;
            }
            if (Number.isFinite(latestExposedMs) && receipt.readAtMs > latestExposedMs + 60_000) {
              return false;
            }
            return true;
          });
        if (threadLoadedBundledSkill) {
          cohort.bundledSkillLoadedThreads += 1;
        }

        const threadParentFamily = resolveModelLineageFamily({
          model: latestInWindowModel,
          executedModel: latestInWindowExecutedModel,
          driver: latestInWindowDriver,
        });
        cohort.modelFamilyBreakdown.set(
          threadParentFamily,
          (cohort.modelFamilyBreakdown.get(threadParentFamily) ?? 0) + 1,
        );
        const driverKey = latestInWindowDriver ?? "unknown";
        cohort.driverBreakdown.set(driverKey, (cohort.driverBreakdown.get(driverKey) ?? 0) + 1);

        const signalConfigured =
          signal.kind === "delegation" &&
          ((signal.taskPromptKeywords?.length ?? 0) > 0 || signal.crossFamilyOnly === true);
        if (!signalConfigured) continue;

        const askKeywords = signal.userAskKeywords ?? [];
        const skipKeywords = signal.userSkipKeywords ?? [];
        const taskPromptKeywords = signal.taskPromptKeywords ?? [];
        const excludeTaskPromptKeywords = signal.excludeTaskPromptKeywords ?? [];
        const crossFamilyOnly = signal.crossFamilyOnly === true;

        // Parse user-stop interrupt timestamps so we only count stops occurring while a matched child ran (#34).
        const userStopEvents = threadInterrupts.flatMap((item) => {
          if (item.runId === null) return [];
          const p = safeJsonParse(item.payloadJson);
          if (p?.message !== RUN_STOPPED_BY_USER_REASON) return [];
          const ts =
            typeof p.startedAt === "string"
              ? Date.parse(p.startedAt)
              : typeof p.createdAt === "string"
                ? Date.parse(p.createdAt)
                : Date.parse(item.updatedAt);
          return Number.isFinite(ts) ? [{ runId: item.runId, timestampMs: ts }] : [];
        });

        let threadMatchedAnyDelegation = false;
        let threadAutoMatched = false;
        let threadDirectManual = false;
        let threadLaterManual = false;
        let threadAmbiguous = false;
        let threadExplicitSkip = false;
        let threadUserStopped = false;
        let threadChildCancelled = false;
        let threadRolledBack = false;
        let sawUnmatchedSegmentEarlier = false;

        for (const segment of humanSegments) {
          const combinedUserText = segment.userTexts.join("\n");
          const intent = classifyUserAskSkipText(combinedUserText, askKeywords, skipKeywords);
          if (intent === "ambiguous") threadAmbiguous = true;
          if (intent === "skip") threadExplicitSkip = true;

          const segmentSubagents = threadSubagents.filter(
            (sub) => sub.runId !== null && segment.runIds.has(sub.runId),
          );
          const matchedSubs = segmentSubagents.filter((sub) => {
            const p = safeJsonParse(sub.payloadJson);
            const childModel = typeof p?.model === "string" ? p.model : null;
            const childExecutedModel =
              typeof p?.executedModel === "string" ? p.executedModel : null;
            const childFamily = resolveModelLineageFamily({
              model: childModel,
              executedModel: childExecutedModel,
              driver: resolveDriverKind(sub.driver),
            });
            // Use the specific run's parent model lineage rather than a thread-wide fallback (#27).
            const runLineage = sub.runId === null ? undefined : runLineageById.get(sub.runId);
            const runParentFamily =
              runLineage === undefined
                ? threadParentFamily
                : resolveModelLineageFamily({
                    model: runLineage.model,
                    executedModel: runLineage.executedModel,
                    driver: runLineage.driver,
                  });
            if (crossFamilyOnly && !isCrossFamilyDelegation(runParentFamily, childFamily)) {
              return false;
            }
            const promptTitle = typeof p?.title === "string" ? p.title : "";
            const promptBody = typeof p?.prompt === "string" ? p.prompt : "";
            return matchesDelegationTaskPrompt(
              promptTitle,
              promptBody,
              taskPromptKeywords,
              excludeTaskPromptKeywords,
            );
          });

          if (matchedSubs.length === 0) {
            // Count unanswered explicit asks whether initial or follow-up (#33).
            if (intent === "ask") {
              if (sawUnmatchedSegmentEarlier) threadLaterManual = true;
              else threadDirectManual = true;
            }
            if (intent === "none") {
              sawUnmatchedSegmentEarlier = true;
            }
            continue;
          }

          threadMatchedAnyDelegation = true;
          if (intent === "ask") {
            if (sawUnmatchedSegmentEarlier) threadLaterManual = true;
            else threadDirectManual = true;
          } else if (intent === "none") {
            threadAutoMatched = true;
          }

          for (const runId of segment.runIds) {
            if (runById.get(runId)?.status === "rolled_back") threadRolledBack = true;
          }

          for (const sub of matchedSubs) {
            cohort.matchedDelegations += 1;
            if (sub.status === "cancelled" || sub.status === "interrupted") {
              threadChildCancelled = true;
            }
            // Count user stop during child ONLY when interrupt timestamp overlaps child execution (#34).
            const subStartMs = sub.startedAt !== null ? Date.parse(sub.startedAt) : Number.NaN;
            const subEndMs =
              sub.completedAt !== null ? Date.parse(sub.completedAt) : Number.POSITIVE_INFINITY;
            if (
              Number.isFinite(subStartMs) &&
              userStopEvents.some(
                (evt) =>
                  segment.runIds.has(evt.runId) &&
                  evt.timestampMs >= subStartMs &&
                  evt.timestampMs <= subEndMs,
              )
            ) {
              threadUserStopped = true;
            }

            const subPayload = safeJsonParse(sub.payloadJson);
            if (sub.childThreadId === null) {
              if (subPayload?.remoteChild != null) {
                cohort.remoteUsageUnobserved += 1;
              }
              if (sub.startedAt !== null && sub.completedAt !== null) {
                const durSec = (Date.parse(sub.completedAt) - Date.parse(sub.startedAt)) / 1000;
                if (Number.isFinite(durSec) && durSec >= 0) cohort.durationSeconds.push(durSec);
              }
              continue;
            }

            // Sum across ALL provider turns on childThreadId; require complete usage & pricing (#36).
            const turnsForChild = childTurnsByThread.get(sub.childThreadId) ?? [];
            cohort.childTurnCounts.push(turnsForChild.length);
            let childDurationMs = 0;
            let childTokens = 0;
            let completeTokenTurns = 0;
            let childCostUsd = 0;
            let pricedCompleteTurns = 0;
            for (const cTurn of turnsForChild) {
              cohort.totalChildTurnsMeasured += 1;
              if (cTurn.startedAt !== null && cTurn.completedAt !== null) {
                const d = Date.parse(cTurn.completedAt) - Date.parse(cTurn.startedAt);
                if (Number.isFinite(d) && d >= 0) childDurationMs += d;
              }
              const cp = safeJsonParse(cTurn.payloadJson);
              const ttu = cp?.turnTokenUsage as
                | {
                    readonly usageStatus?: string;
                    readonly inputTokens?: number;
                    readonly cachedInputTokens?: number;
                    readonly cacheCreationTokens?: number;
                    readonly outputTokens?: number;
                    readonly models?: ReadonlyArray<string>;
                  }
                | undefined;
              const isCompleteUsage =
                ttu !== undefined &&
                ttu.usageStatus === "complete" &&
                typeof ttu.inputTokens === "number" &&
                typeof ttu.outputTokens === "number";
              if (isCompleteUsage) {
                cohort.turnsWithTokenUsage += 1;
                completeTokenTurns += 1;
                childTokens += ttu.inputTokens + ttu.outputTokens;
                const modelForCost =
                  ttu.models?.[0] ??
                  (typeof cp?.model === "string" ? cp.model : null) ??
                  (typeof subPayload?.model === "string" ? subPayload.model : null);
                const usd = estimateTurnCostUsd(resolveDriverKind(sub.driver), modelForCost, {
                  inputTokens: ttu.inputTokens,
                  outputTokens: ttu.outputTokens,
                  ...(ttu.cachedInputTokens === undefined
                    ? {}
                    : { cachedInputTokens: ttu.cachedInputTokens }),
                  ...(ttu.cacheCreationTokens === undefined
                    ? {}
                    : { cacheCreationTokens: ttu.cacheCreationTokens }),
                });
                if (usd !== null) {
                  pricedCompleteTurns += 1;
                  childCostUsd += usd;
                }
              }
            }
            if (childDurationMs > 0) {
              cohort.durationSeconds.push(childDurationMs / 1000);
            } else if (sub.startedAt !== null && sub.completedAt !== null) {
              const durSec = (Date.parse(sub.completedAt) - Date.parse(sub.startedAt)) / 1000;
              if (Number.isFinite(durSec) && durSec >= 0) cohort.durationSeconds.push(durSec);
            }
            if (turnsForChild.length > 0 && completeTokenTurns === turnsForChild.length) {
              cohort.totalTokens.push(childTokens);
            }
            if (turnsForChild.length > 0 && pricedCompleteTurns === turnsForChild.length) {
              cohort.estimatedUsd.push(childCostUsd);
            }
          }
        }

        // Separate diagnostic bucket for cross-family `t3_thread_launch` children created during
        // an exposed human request segment within the reporting window (#34, R2-13).
        const misroutedCrossFamily = threadLaunches.some((child) => {
          const childMs = Date.parse(child.createdAt);
          if (!Number.isFinite(childMs)) return false;
          const overlappingSegment = humanSegments.find(
            (segment) => childMs >= segment.minTimeMs && childMs <= segment.maxTimeMs,
          );
          if (overlappingSegment === undefined) return false;
          let segLineage:
            | {
                readonly driver: string | null;
                readonly model: string | null;
                readonly executedModel: string | null;
              }
            | undefined;
          for (const runId of overlappingSegment.runIds) {
            const candidate = runLineageById.get(runId);
            if (candidate !== undefined) segLineage = candidate;
          }
          const segmentParentFamily =
            segLineage === undefined
              ? threadParentFamily
              : resolveModelLineageFamily({
                  model: segLineage.model,
                  executedModel: segLineage.executedModel,
                  driver: segLineage.driver,
                });
          const childFamily = resolveModelLineageFamily({
            model: child.model,
            driver: resolveDriverKind(child.defaultProvider),
          });
          return crossFamilyOnly ? isCrossFamilyDelegation(segmentParentFamily, childFamily) : true;
        });

        // Only count threads with an actual matched delegation in the triggered denominator (#20).
        if (
          expectedSkillKey !== null &&
          recordingStartedAtMs !== null &&
          threadMatchedAnyDelegation
        ) {
          const latestTurnMs =
            latestObservedIso !== undefined ? Date.parse(latestObservedIso) : Number.NaN;
          if (Number.isFinite(latestTurnMs) && latestTurnMs >= recordingStartedAtMs) {
            cohort.bundledSkillTriggeredEligibleDenom += 1;
            if (threadLoadedBundledSkill) {
              cohort.bundledSkillLoadedAmongTriggeredNum += 1;
            }
          }
        }
        if (threadAutoMatched) {
          cohort.autoMatchThreads += 1;
          addSample(cohort, meta.row, "auto_likely_match");
        }
        if (threadDirectManual) {
          cohort.directManualAskThreads += 1;
          addSample(cohort, meta.row, "direct_manual_ask");
        }
        if (threadLaterManual) {
          cohort.laterManualAskThreads += 1;
          addSample(cohort, meta.row, "later_manual_ask");
        }
        if (threadAmbiguous) {
          cohort.ambiguousAskSkipThreads += 1;
          addSample(cohort, meta.row, "ambiguous_ask_skip");
        }
        if (threadExplicitSkip) {
          cohort.explicitSkipThreads += 1;
          addSample(cohort, meta.row, "explicit_skip");
        }
        if (threadUserStopped) {
          cohort.userStopDuringChildThreads += 1;
          addSample(cohort, meta.row, "user_stop_during_child");
        }
        if (threadChildCancelled) {
          cohort.childCancelledThreads += 1;
          addSample(cohort, meta.row, "child_cancelled");
        }
        if (threadRolledBack) {
          cohort.rolledBackThreads += 1;
          addSample(cohort, meta.row, "rolled_back");
        }
        if (misroutedCrossFamily) {
          cohort.misroutedLaunchThreads += 1;
          addSample(cohort, meta.row, "misrouted_launch");
        }
      }

      const matchLabel: GlobalRuleCohortMetrics["matchLabel"] =
        signal.kind !== "delegation"
          ? "unconfigured"
          : (signal.taskPromptKeywords?.length ?? 0) > 0
            ? "likely_rule_match"
            : signal.crossFamilyOnly === true
              ? "cross_family_delegation"
              : "unconfigured";

      const cohortMetrics: Array<GlobalRuleCohortMetrics> = [...cohorts.values()]
        .toSorted((left, right) => {
          const leftMax = Math.max(...left.versions);
          const rightMax = Math.max(...right.versions);
          if (rightMax !== leftMax) return rightMax - leftMax;
          const leftSeen = left.firstSeenAt ?? "";
          const rightSeen = right.firstSeenAt ?? "";
          if (rightSeen !== leftSeen) return rightSeen.localeCompare(leftSeen);
          return left.ruleDigest.localeCompare(right.ruleDigest);
        })
        .map((acc) => ({
          ruleDigest: acc.ruleDigest,
          versions: [...acc.versions].toSorted((a, b) => a - b).map((v) => PositiveInt.make(v)),
          scope: acc.scope,
          byteLength: NonNegativeInt.make(acc.byteLength),
          bundledSkillId: acc.bundledSkillId,
          bundledSkillDigest: acc.bundledSkillDigest,
          firstSeenAt: acc.firstSeenAt,
          cleanThreads: NonNegativeInt.make(acc.cleanThreads),
          requestSegments: NonNegativeInt.make(acc.requestSegments),
          modelFamilyBreakdown: Object.fromEntries(
            [...acc.modelFamilyBreakdown.entries()].map(([k, v]) => [k, NonNegativeInt.make(v)]),
          ),
          driverBreakdown: Object.fromEntries(
            [...acc.driverBreakdown.entries()].map(([k, v]) => [k, NonNegativeInt.make(v)]),
          ),
          shadowBreakdown: {
            clean: NonNegativeInt.make(acc.shadowClean),
            shadowed: NonNegativeInt.make(acc.shadowShadowed),
            unknown: NonNegativeInt.make(acc.shadowUnknown),
          },
          bundledSkillLoads: {
            loadedThreads: NonNegativeInt.make(acc.bundledSkillLoadedThreads),
            loadedAmongTriggered: computeExploratoryRate(
              acc.bundledSkillLoadedAmongTriggeredNum,
              acc.bundledSkillTriggeredEligibleDenom,
            ),
            recordingStartedAt: receiptSnapshot.recordingStartedAt,
          },
          matchLabel,
          autoMatchThreads:
            matchLabel === "unconfigured"
              ? computeExploratoryRate(0, 0)
              : computeExploratoryRate(acc.autoMatchThreads, acc.cleanThreads),
          directManualAskThreads: NonNegativeInt.make(acc.directManualAskThreads),
          laterManualAskThreads: NonNegativeInt.make(acc.laterManualAskThreads),
          ambiguousAskSkipThreads: NonNegativeInt.make(acc.ambiguousAskSkipThreads),
          trueRecallStatus: "UNOBSERVED" as const,
          friction: {
            explicitSkipThreads: NonNegativeInt.make(acc.explicitSkipThreads),
            userStopDuringChildThreads: NonNegativeInt.make(acc.userStopDuringChildThreads),
            childCancelledThreads: NonNegativeInt.make(acc.childCancelledThreads),
            rolledBackThreads: NonNegativeInt.make(acc.rolledBackThreads),
            misroutedLaunchThreads: NonNegativeInt.make(acc.misroutedLaunchThreads),
          },
          overhead: {
            matchedDelegations: NonNegativeInt.make(acc.matchedDelegations),
            remoteUsageUnobserved: NonNegativeInt.make(acc.remoteUsageUnobserved),
            tokenCoverageRatio:
              acc.totalChildTurnsMeasured === 0
                ? null
                : Number((acc.turnsWithTokenUsage / acc.totalChildTurnsMeasured).toFixed(4)),
            childTurns: computeDistribution(acc.childTurnCounts),
            durationSeconds: computeDistribution(acc.durationSeconds),
            totalTokens: computeDistribution(acc.totalTokens),
            estimatedUsd: computeDistribution(acc.estimatedUsd),
          },
          sampleThreads: acc.sampleThreads,
        }));

      const currentCohort =
        currentDigest === null
          ? undefined
          : cohortMetrics.find((c) => c.ruleDigest === currentDigest);
      const lowActivityNote =
        currentRule?.enabled === true &&
        matchLabel !== "unconfigured" &&
        currentCohort !== undefined &&
        currentCohort.cleanThreads >= LOW_ACTIVITY_NOTE_MIN_THREADS &&
        currentCohort.autoMatchThreads.numerator === 0 &&
        currentCohort.autoMatchThreads.wilson95High !== null
          ? `0 observed matches across ${currentCohort.cleanThreads} clean threads (exploratory Wilson 95% upper bound <= ${(currentCohort.autoMatchThreads.wilson95High * 100).toFixed(1)}%). Inspect rule wording or disable if unused.`
          : null;

      ruleEntries.push({
        ruleId: GlobalAgentRuleId.make(ruleId),
        title: currentRule?.title ?? `${ruleId} (retired)`,
        currentlyEnabled: currentRule?.enabled ?? false,
        currentVersion: currentRule?.version ?? null,
        currentDigest,
        currentBundledSkillId,
        currentBundledSkillDigest,
        currentBundledSkillUnresolved,
        currentByteLength: NonNegativeInt.make(currentByteLength),
        byteBudgetShare,
        mixedHistoryThreads: NonNegativeInt.make(mixedHistoryThreads),
        deferredReloadTurns: NonNegativeInt.make(deferredReloadTurns),
        cohorts: cohortMetrics,
        lowActivityNote,
      });
    }

    return {
      generatedAt: IsoDateTime.make(DateTime.formatIso(nowUtc)),
      windowDays,
      totalEnabledBytes: NonNegativeInt.make(totalEnabledBytes),
      totalBudgetBytes: PositiveInt.make(GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES),
      bundledSkills: [...bundledSkills],
      nativeOverlap,
      methodNotes,
      rules: ruleEntries,
    };
  });

  return { query };
});

export const layer = Layer.effect(GlobalAgentRuleAnalyticsService, make);
