import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** Hard UTF-8 byte ceiling per rule body; rendered wrapper stays strictly <= 4,000 bytes for Codex. */
export const GLOBAL_AGENT_RULE_MAX_BODY_BYTES = 3_600;
/** Hard UTF-8 byte ceiling for any single rendered rule block (Codex additionalContext limit). */
export const GLOBAL_AGENT_RULE_MAX_RENDERED_BYTES = 4_000;
/** Hard UTF-8 byte ceiling across enabled `scope: "all"` rules (Claude SubagentStart headroom). */
export const GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES = 6_000;
/** Hard UTF-8 byte ceiling across all enabled rules combined. */
export const GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES = 12_000;
/** Maximum number of simultaneously enabled global rules. */
export const GLOBAL_AGENT_MAX_ENABLED_RULES = 12;
/** Maximum total configured rules (enabled + disabled). */
export const GLOBAL_AGENT_MAX_RULES = 64;
/** Maximum keywords per signal list. */
export const GLOBAL_AGENT_MAX_SIGNAL_KEYWORDS = 24;
/** Maximum characters per individual signal keyword. */
export const GLOBAL_AGENT_MAX_SIGNAL_KEYWORD_LENGTH = 80;

/** Explicit bundle digest stamped when zero rules apply to a turn (distinct from unrecorded). */
export const EMPTY_GLOBAL_RULE_BUNDLE_DIGEST = "empty";

/** Forbidden T3 envelope and rule-wrapper delimiters that would break prompt replay stripping. */
export const GLOBAL_AGENT_RULE_FORBIDDEN_DELIMITER_PATTERN =
  /<\/?t3_code(?:_orchestration)?_instructions\b|<\/?user_request\b|\[T3 Code |<\/?t3_global_rule\b/i;

const textEncoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).length;
}

/** True when `value` contains an unpaired UTF-16 surrogate code unit (rejected by Codex RPC). */
export function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
        continue;
      }
      return true;
    }
    if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

export function hasForbiddenGlobalRuleDelimiter(body: string): boolean {
  return GLOBAL_AGENT_RULE_FORBIDDEN_DELIMITER_PATTERN.test(body);
}

export const GlobalAgentRuleId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]{0,63}$/),
).pipe(Schema.brand("GlobalAgentRuleId"));
export type GlobalAgentRuleId = typeof GlobalAgentRuleId.Type;

export const GlobalAgentRuleScope = Schema.Literals(["root-only", "all"]);
export type GlobalAgentRuleScope = typeof GlobalAgentRuleScope.Type;

export const GlobalAgentRuleTitle = TrimmedNonEmptyString.check(
  Schema.isMaxLength(120),
  Schema.makeFilter((value) =>
    hasLoneSurrogate(value) ? "Rule title must not contain unpaired UTF-16 surrogates." : true,
  ),
);
export type GlobalAgentRuleTitle = typeof GlobalAgentRuleTitle.Type;

export const GlobalAgentRuleBody = Schema.String.check(
  Schema.makeFilter((value) => {
    const trimmed = value.trim();
    if (trimmed.length === 0) return "Rule body must not be empty.";
    if (hasLoneSurrogate(value)) {
      return "Rule body must not contain unpaired UTF-16 surrogates.";
    }
    if (utf8ByteLength(value) > GLOBAL_AGENT_RULE_MAX_BODY_BYTES) {
      return `Rule body must be at most ${GLOBAL_AGENT_RULE_MAX_BODY_BYTES} UTF-8 bytes.`;
    }
    if (hasForbiddenGlobalRuleDelimiter(value)) {
      return "Rule body must not contain T3 instruction envelope or <t3_global_rule> delimiters.";
    }
    return true;
  }),
);
export type GlobalAgentRuleBody = typeof GlobalAgentRuleBody.Type;

const SignalKeyword = TrimmedNonEmptyString.check(
  Schema.isMaxLength(GLOBAL_AGENT_MAX_SIGNAL_KEYWORD_LENGTH),
);
const SignalKeywordList = Schema.Array(SignalKeyword).check(
  Schema.isMaxLength(GLOBAL_AGENT_MAX_SIGNAL_KEYWORDS),
);

/**
 * Owner-only passive analytics classifier configuration.
 * Never exposed to agents via `t3_global_instructions_read`.
 */
export const GlobalAgentRuleSignal = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("none"),
  }),
  Schema.Struct({
    kind: Schema.Literal("delegation"),
    crossFamilyOnly: Schema.optionalKey(Schema.Boolean),
    taskPromptKeywords: Schema.optionalKey(SignalKeywordList),
    userAskKeywords: Schema.optionalKey(SignalKeywordList),
    userSkipKeywords: Schema.optionalKey(SignalKeywordList),
  }),
]);
export type GlobalAgentRuleSignal = typeof GlobalAgentRuleSignal.Type;

export const GlobalAgentInstructionRule = Schema.Struct({
  id: GlobalAgentRuleId,
  title: GlobalAgentRuleTitle,
  version: PositiveInt,
  scope: GlobalAgentRuleScope,
  enabled: Schema.Boolean,
  body: GlobalAgentRuleBody,
  updatedAt: IsoDateTime,
  signal: Schema.optionalKey(GlobalAgentRuleSignal),
});
export type GlobalAgentInstructionRule = typeof GlobalAgentInstructionRule.Type;

export const GlobalAgentInstructionsSettings = Schema.Struct({
  rules: Schema.Array(GlobalAgentInstructionRule)
    .check(Schema.isMaxLength(GLOBAL_AGENT_MAX_RULES))
    .pipe(Schema.withDecodingDefault(Effect.succeed([]))),
});
export type GlobalAgentInstructionsSettings = typeof GlobalAgentInstructionsSettings.Type;

export const DEFAULT_GLOBAL_AGENT_INSTRUCTIONS_SETTINGS: GlobalAgentInstructionsSettings =
  Schema.decodeSync(GlobalAgentInstructionsSettings)({});

/** Compact provenance reference persisted on `OrchestrationV2ProviderTurn`. */
export const GlobalRuleDeliveryStatus = Schema.Literals([
  "injected",
  "inherited_session",
  "deferred_reload",
  "skipped_command",
  "not_landed",
]);
export type GlobalRuleDeliveryStatus = typeof GlobalRuleDeliveryStatus.Type;

export const OrchestrationV2GlobalRuleProvenance = Schema.Struct({
  bundleDigest: TrimmedNonEmptyString,
  delivery: GlobalRuleDeliveryStatus,
});
export type OrchestrationV2GlobalRuleProvenance = typeof OrchestrationV2GlobalRuleProvenance.Type;

/** Content-addressed snapshot records stored in `GlobalRuleSnapshotStore`. */
export const GlobalRuleContentSnapshot = Schema.Struct({
  ruleDigest: TrimmedNonEmptyString,
  id: GlobalAgentRuleId,
  scope: GlobalAgentRuleScope,
  body: Schema.String,
  byteLength: NonNegativeInt,
  firstSeenAt: IsoDateTime,
  versions: Schema.Array(PositiveInt),
});
export type GlobalRuleContentSnapshot = typeof GlobalRuleContentSnapshot.Type;

export const GlobalRuleBundleEntry = Schema.Struct({
  id: GlobalAgentRuleId,
  version: PositiveInt,
  ruleDigest: TrimmedNonEmptyString,
  scope: GlobalAgentRuleScope,
  byteLength: NonNegativeInt,
});
export type GlobalRuleBundleEntry = typeof GlobalRuleBundleEntry.Type;

export const GlobalRuleBundleSnapshot = Schema.Struct({
  bundleDigest: TrimmedNonEmptyString,
  rules: Schema.Array(GlobalRuleBundleEntry),
  firstSeenAt: IsoDateTime,
});
export type GlobalRuleBundleSnapshot = typeof GlobalRuleBundleSnapshot.Type;

/** RPC inputs & results. */
export const GlobalAgentInstructionsUpsertRuleInput = Schema.Struct({
  id: GlobalAgentRuleId,
  title: GlobalAgentRuleTitle,
  scope: GlobalAgentRuleScope,
  enabled: Schema.Boolean,
  body: GlobalAgentRuleBody,
  signal: Schema.optionalKey(GlobalAgentRuleSignal),
});
export type GlobalAgentInstructionsUpsertRuleInput =
  typeof GlobalAgentInstructionsUpsertRuleInput.Type;

export const GlobalAgentInstructionsDeleteRuleInput = Schema.Struct({
  id: GlobalAgentRuleId,
});
export type GlobalAgentInstructionsDeleteRuleInput =
  typeof GlobalAgentInstructionsDeleteRuleInput.Type;

export const GlobalAgentInstructionsSetRuleEnabledInput = Schema.Struct({
  id: GlobalAgentRuleId,
  enabled: Schema.Boolean,
});
export type GlobalAgentInstructionsSetRuleEnabledInput =
  typeof GlobalAgentInstructionsSetRuleEnabledInput.Type;

export class GlobalAgentInstructionsError extends Schema.TaggedError<GlobalAgentInstructionsError>()(
  "GlobalAgentInstructionsError",
  {
    code: Schema.Literals(["invalid_rule", "budget_exceeded", "not_found", "storage_error"]),
    message: Schema.String,
  },
) {}

/** Read-only host native dotfile overlap advisory (never edits user files). */
export const NativeInstructionOverlapFinding = Schema.Struct({
  provider: Schema.Literals(["claude", "codex", "gemini"]),
  fileName: Schema.String,
  matchedTerms: Schema.Array(Schema.String),
});
export type NativeInstructionOverlapFinding = typeof NativeInstructionOverlapFinding.Type;

export const NativeInstructionOverlapReport = Schema.Struct({
  checkedAt: IsoDateTime,
  findings: Schema.Array(NativeInstructionOverlapFinding),
  baselineConfounded: Schema.Boolean,
  note: Schema.String,
});
export type NativeInstructionOverlapReport = typeof NativeInstructionOverlapReport.Type;

/** Passive analytics schemas (descriptive, exploratory Wilson CIs, zero auto-retire verdicts). */
export const ExploratoryRateStatus = Schema.Literals(["UNOBSERVED", "LOW_SAMPLE", "OBSERVED"]);
export type ExploratoryRateStatus = typeof ExploratoryRateStatus.Type;

export const ExploratoryRate = Schema.Struct({
  status: ExploratoryRateStatus,
  numerator: NonNegativeInt,
  denominator: NonNegativeInt,
  rate: Schema.NullOr(Schema.Number),
  wilson95Low: Schema.NullOr(Schema.Number),
  wilson95High: Schema.NullOr(Schema.Number),
});
export type ExploratoryRate = typeof ExploratoryRate.Type;

export const NumericDistribution = Schema.Struct({
  count: NonNegativeInt,
  median: Schema.NullOr(Schema.Number),
  p25: Schema.NullOr(Schema.Number),
  p75: Schema.NullOr(Schema.Number),
  p90: Schema.NullOr(Schema.Number),
});
export type NumericDistribution = typeof NumericDistribution.Type;

export const AnalyticsThreadRef = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  updatedAt: IsoDateTime,
  bucket: Schema.Literals([
    "auto_likely_match",
    "direct_manual_ask",
    "later_manual_ask",
    "ambiguous_ask_skip",
    "explicit_skip",
    "user_stop_during_child",
    "child_cancelled",
    "rolled_back",
    "misrouted_launch",
  ]),
});
export type AnalyticsThreadRef = typeof AnalyticsThreadRef.Type;

export const GlobalRuleCohortMetrics = Schema.Struct({
  ruleDigest: TrimmedNonEmptyString,
  versions: Schema.Array(PositiveInt),
  scope: GlobalAgentRuleScope,
  byteLength: NonNegativeInt,
  cleanThreads: NonNegativeInt,
  requestSegments: NonNegativeInt,
  modelFamilyBreakdown: Schema.Record(Schema.String, NonNegativeInt),
  driverBreakdown: Schema.Record(Schema.String, NonNegativeInt),
  matchLabel: Schema.Literals(["likely_rule_match", "cross_family_delegation", "unconfigured"]),
  autoMatchThreads: ExploratoryRate,
  directManualAskThreads: NonNegativeInt,
  laterManualAskThreads: NonNegativeInt,
  ambiguousAskSkipThreads: NonNegativeInt,
  trueRecallStatus: Schema.Literal("UNOBSERVED"),
  friction: Schema.Struct({
    explicitSkipThreads: NonNegativeInt,
    userStopDuringChildThreads: NonNegativeInt,
    childCancelledThreads: NonNegativeInt,
    rolledBackThreads: NonNegativeInt,
    misroutedLaunchThreads: NonNegativeInt,
  }),
  overhead: Schema.Struct({
    matchedDelegations: NonNegativeInt,
    remoteUsageUnobserved: NonNegativeInt,
    tokenCoverageRatio: Schema.NullOr(Schema.Number),
    childTurns: NumericDistribution,
    durationSeconds: NumericDistribution,
    totalTokens: NumericDistribution,
    estimatedUsd: NumericDistribution,
  }),
  sampleThreads: Schema.Array(AnalyticsThreadRef),
});
export type GlobalRuleCohortMetrics = typeof GlobalRuleCohortMetrics.Type;

export const GlobalRuleAnalyticsEntry = Schema.Struct({
  ruleId: GlobalAgentRuleId,
  title: Schema.String,
  currentlyEnabled: Schema.Boolean,
  currentVersion: Schema.NullOr(PositiveInt),
  currentDigest: Schema.NullOr(TrimmedNonEmptyString),
  currentByteLength: NonNegativeInt,
  byteBudgetShare: Schema.Number,
  mixedHistoryThreads: NonNegativeInt,
  deferredReloadTurns: NonNegativeInt,
  cohorts: Schema.Array(GlobalRuleCohortMetrics),
  lowActivityNote: Schema.NullOr(Schema.String),
});
export type GlobalRuleAnalyticsEntry = typeof GlobalRuleAnalyticsEntry.Type;

export const GlobalAgentRuleAnalyticsQuery = Schema.Struct({
  ruleId: Schema.optionalKey(GlobalAgentRuleId),
  windowDays: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 }))),
});
export type GlobalAgentRuleAnalyticsQuery = typeof GlobalAgentRuleAnalyticsQuery.Type;

export const GlobalAgentRuleAnalyticsReport = Schema.Struct({
  generatedAt: IsoDateTime,
  windowDays: PositiveInt,
  totalEnabledBytes: NonNegativeInt,
  totalBudgetBytes: PositiveInt,
  nativeOverlap: NativeInstructionOverlapReport,
  methodNotes: Schema.Array(Schema.String),
  rules: Schema.Array(GlobalRuleAnalyticsEntry),
});
export type GlobalAgentRuleAnalyticsReport = typeof GlobalAgentRuleAnalyticsReport.Type;
