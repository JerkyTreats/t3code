// oxlint-disable-next-line effecttsgo/node-builtin-import -- rule compilation and digesting run synchronously inside prompt builders.
import * as NodeCrypto from "node:crypto";
import {
  EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
  GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES,
  GLOBAL_AGENT_MAX_ENABLED_RULES,
  GLOBAL_AGENT_MAX_RULES,
  GLOBAL_AGENT_RULE_MAX_BODY_BYTES,
  GLOBAL_AGENT_RULE_MAX_RENDERED_BYTES,
  GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES,
  GlobalAgentRuleId,
  hasForbiddenGlobalRuleDelimiter,
  hasLoneSurrogate,
  utf8ByteLength,
  type GlobalAgentInstructionRule,
  type GlobalAgentInstructionsSettings,
  type GlobalAgentRuleScope,
  type GlobalRuleBundleEntry,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  isDelegatedAppThread,
  isListedThreadLineage,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts/orchestrationV2";

const ROOT_ONLY_DEFENSE_LINE =
  "Scope: top-level user threads only. Ignore this rule inside delegated tasks or subagents.";

export interface CompiledGlobalAgentRule {
  readonly id: GlobalAgentRuleId;
  readonly version: number;
  readonly scope: GlobalAgentRuleScope;
  readonly ruleDigest: string;
  readonly body: string;
  readonly byteLength: number;
  readonly rendered: string;
  readonly renderedBytes: number;
  readonly codexKey: string;
}

export interface CompiledGlobalAgentInstructions {
  readonly rootEligible: boolean;
  /** Content-addressed digest of the active rule set ("empty" when 0 rules apply). */
  readonly bundleDigest: string;
  readonly activeRules: ReadonlyArray<CompiledGlobalAgentRule>;
  /** Subset of active rules with `scope: "all"`, for native subagent hooks (Claude, OpenCode). */
  readonly allScopeRules: ReadonlyArray<CompiledGlobalAgentRule>;
  readonly allScopeBundleDigest: string;
  /** Combined prompt block for non-Codex providers; empty string when no rules apply. */
  readonly rendered: string;
  /** Combined prompt block for native subagents (`scope: "all"` only). */
  readonly allScopeRendered: string;
  /** Stable per-rule Codex `additionalContext` entries, each strictly <= 4,000 UTF-8 bytes. */
  readonly codexEntries: ReadonlyArray<readonly [key: string, value: string]>;
  /** Bundle entries for persisting in `GlobalRuleSnapshotStore` before stamping turns. */
  readonly snapshotEntries: ReadonlyArray<GlobalRuleBundleEntry>;
}

export const EMPTY_COMPILED_GLOBAL_AGENT_INSTRUCTIONS: CompiledGlobalAgentInstructions = {
  rootEligible: true,
  bundleDigest: EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
  activeRules: [],
  allScopeRules: [],
  allScopeBundleDigest: EMPTY_GLOBAL_RULE_BUNDLE_DIGEST,
  rendered: "",
  allScopeRendered: "",
  codexEntries: [],
  snapshotEntries: [],
};

/**
 * Pure thread-level eligibility for `scope: "root-only"` rules. Never depends on per-turn
 * message metadata; excludes delegated children, side chats, workflows, and agent MCP forks/launches.
 */
export function isGlobalRuleRootEligible(
  thread: Pick<
    OrchestrationV2AppThread,
    "lineage" | "delegatedFrom" | "workflowRun" | "launchedFrom" | "createdBy" | "creationSource"
  >,
): boolean {
  if (!isListedThreadLineage(thread.lineage)) return false;
  if (isDelegatedAppThread(thread)) return false;
  if (thread.workflowRun != null) return false;
  if (thread.launchedFrom != null) return false;
  if (thread.createdBy === "agent" && thread.creationSource === "mcp") return false;
  return true;
}

function sha256Hex(value: string): string {
  return NodeCrypto.createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Renders one rule without UI-only `title` or display `version`, so reverting v3 to v1's exact
 * body produces the exact same rendered bytes and content digest.
 */
export function renderGlobalAgentRule(rule: {
  readonly id: string;
  readonly scope: GlobalAgentRuleScope;
  readonly body: string;
}): string {
  const header = `<t3_global_rule id="${rule.id}" scope="${rule.scope}">`;
  const defense = rule.scope === "root-only" ? `${ROOT_ONLY_DEFENSE_LINE}\n` : "";
  return `${header}\n${defense}${rule.body}\n</t3_global_rule>`;
}

export function computeGlobalRuleContentDigest(rule: {
  readonly id: string;
  readonly scope: GlobalAgentRuleScope;
  readonly body: string;
}): string {
  return sha256Hex(renderGlobalAgentRule(rule));
}

export function computeGlobalRuleBundleDigest(
  rules: ReadonlyArray<Pick<CompiledGlobalAgentRule, "id" | "ruleDigest">>,
): string {
  if (rules.length === 0) return EMPTY_GLOBAL_RULE_BUNDLE_DIGEST;
  const canonical = rules.map((entry) => `${entry.id}:${entry.ruleDigest}`).join("\n");
  return sha256Hex(canonical);
}

export interface GlobalAgentRuleBudgetValidation {
  readonly ok: true;
  readonly enabledCount: number;
  readonly totalEnabledBytes: number;
  readonly allScopeBytes: number;
}

export interface GlobalAgentRuleBudgetFailure {
  readonly ok: false;
  readonly code: "invalid_rule" | "budget_exceeded";
  readonly message: string;
}

export function validateGlobalAgentInstructionRules(
  rules: ReadonlyArray<GlobalAgentInstructionRule>,
): GlobalAgentRuleBudgetValidation | GlobalAgentRuleBudgetFailure {
  if (rules.length > GLOBAL_AGENT_MAX_RULES) {
    return {
      ok: false,
      code: "budget_exceeded",
      message: `At most ${GLOBAL_AGENT_MAX_RULES} global rules may be stored.`,
    };
  }
  const seenIds = new Set<string>();
  let enabledCount = 0;
  let totalEnabledBytes = 0;
  let allScopeBytes = 0;
  for (const rule of rules) {
    if (seenIds.has(rule.id)) {
      return { ok: false, code: "invalid_rule", message: `Duplicate rule id '${rule.id}'.` };
    }
    seenIds.add(rule.id);
    if (hasLoneSurrogate(rule.title) || hasLoneSurrogate(rule.body)) {
      return {
        ok: false,
        code: "invalid_rule",
        message: `Rule '${rule.id}' must not contain unpaired UTF-16 surrogates.`,
      };
    }
    const bodyBytes = utf8ByteLength(rule.body);
    if (rule.body.trim().length === 0) {
      return { ok: false, code: "invalid_rule", message: `Rule '${rule.id}' body is empty.` };
    }
    if (bodyBytes > GLOBAL_AGENT_RULE_MAX_BODY_BYTES) {
      return {
        ok: false,
        code: "budget_exceeded",
        message: `Rule '${rule.id}' body (${bodyBytes} bytes) exceeds ${GLOBAL_AGENT_RULE_MAX_BODY_BYTES} UTF-8 bytes.`,
      };
    }
    if (hasForbiddenGlobalRuleDelimiter(rule.body)) {
      return {
        ok: false,
        code: "invalid_rule",
        message: `Rule '${rule.id}' contains a forbidden T3 instruction delimiter.`,
      };
    }
    const renderedBytes = utf8ByteLength(renderGlobalAgentRule(rule));
    if (renderedBytes > GLOBAL_AGENT_RULE_MAX_RENDERED_BYTES) {
      return {
        ok: false,
        code: "budget_exceeded",
        message: `Rule '${rule.id}' rendered entry (${renderedBytes} bytes) exceeds ${GLOBAL_AGENT_RULE_MAX_RENDERED_BYTES} UTF-8 bytes.`,
      };
    }
    if (!rule.enabled) continue;
    enabledCount += 1;
    totalEnabledBytes += bodyBytes;
    if (rule.scope === "all") allScopeBytes += bodyBytes;
  }
  if (enabledCount > GLOBAL_AGENT_MAX_ENABLED_RULES) {
    return {
      ok: false,
      code: "budget_exceeded",
      message: `At most ${GLOBAL_AGENT_MAX_ENABLED_RULES} global rules may be enabled at once.`,
    };
  }
  if (allScopeBytes > GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES) {
    return {
      ok: false,
      code: "budget_exceeded",
      message: `Combined enabled 'all'-scope rules (${allScopeBytes} bytes) exceed ${GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES} UTF-8 bytes.`,
    };
  }
  if (totalEnabledBytes > GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES) {
    return {
      ok: false,
      code: "budget_exceeded",
      message: `Combined enabled global rules (${totalEnabledBytes} bytes) exceed ${GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES} UTF-8 bytes.`,
    };
  }
  return { ok: true, enabledCount, totalEnabledBytes, allScopeBytes };
}

function compileRuleEntry(rule: GlobalAgentInstructionRule): CompiledGlobalAgentRule | undefined {
  if (!rule.enabled) return undefined;
  const bodyBytes = utf8ByteLength(rule.body);
  if (
    rule.body.trim().length === 0 ||
    bodyBytes > GLOBAL_AGENT_RULE_MAX_BODY_BYTES ||
    hasForbiddenGlobalRuleDelimiter(rule.body)
  ) {
    return undefined;
  }
  const rendered = renderGlobalAgentRule(rule);
  const renderedBytes = utf8ByteLength(rendered);
  if (renderedBytes > GLOBAL_AGENT_RULE_MAX_RENDERED_BYTES) {
    return undefined;
  }
  return {
    id: rule.id,
    version: rule.version,
    scope: rule.scope,
    ruleDigest: sha256Hex(rendered),
    body: rule.body,
    byteLength: bodyBytes,
    rendered,
    renderedBytes,
    codexKey: `t3_code_global_rule_${rule.id}`,
  };
}

function renderBundleBlock(rules: ReadonlyArray<CompiledGlobalAgentRule>): string {
  if (rules.length === 0) return "";
  return `## Global agent instructions\n\n${rules.map((rule) => rule.rendered).join("\n\n")}`;
}

/**
 * Compiles configured rules for one thread. Enforces budgets and delimiter safety defensively even
 * if rules were hand-edited on disk.
 */
export function compileGlobalAgentInstructions(
  settings: GlobalAgentInstructionsSettings | undefined,
  thread: Pick<
    OrchestrationV2AppThread,
    "lineage" | "delegatedFrom" | "workflowRun" | "launchedFrom" | "createdBy" | "creationSource"
  >,
): CompiledGlobalAgentInstructions {
  const rootEligible = isGlobalRuleRootEligible(thread);
  const configured = settings?.rules ?? [];
  if (configured.length === 0) {
    return { ...EMPTY_COMPILED_GLOBAL_AGENT_INSTRUCTIONS, rootEligible };
  }
  const compiledAll: Array<CompiledGlobalAgentRule> = [];
  let totalBytes = 0;
  let allScopeBytes = 0;
  const seenIds = new Set<string>();
  for (const rule of configured) {
    if (seenIds.has(rule.id)) continue;
    const compiled = compileRuleEntry(rule);
    if (compiled === undefined) continue;
    if (compiledAll.length >= GLOBAL_AGENT_MAX_ENABLED_RULES) break;
    if (totalBytes + compiled.byteLength > GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES) continue;
    if (
      compiled.scope === "all" &&
      allScopeBytes + compiled.byteLength > GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES
    ) {
      continue;
    }
    seenIds.add(rule.id);
    totalBytes += compiled.byteLength;
    if (compiled.scope === "all") allScopeBytes += compiled.byteLength;
    compiledAll.push(compiled);
  }
  // Sort deterministically by id so bundle digests and prompt caches do not depend on UI order.
  compiledAll.sort((left, right) => left.id.localeCompare(right.id));
  const activeRules = compiledAll.filter((rule) => rootEligible || rule.scope === "all");
  const allScopeRules = compiledAll.filter((rule) => rule.scope === "all");
  return {
    rootEligible,
    bundleDigest: computeGlobalRuleBundleDigest(activeRules),
    activeRules,
    allScopeRules,
    allScopeBundleDigest: computeGlobalRuleBundleDigest(allScopeRules),
    rendered: renderBundleBlock(activeRules),
    allScopeRendered: renderBundleBlock(allScopeRules),
    codexEntries: activeRules.map((rule) => [rule.codexKey, rule.rendered] as const),
    snapshotEntries: activeRules.map((rule) => ({
      id: rule.id,
      version: rule.version,
      ruleDigest: rule.ruleDigest,
      scope: rule.scope,
      byteLength: rule.byteLength,
    })),
  };
}

/** Explicit opt-in starter template for Optima Review Mode 1 (never enabled automatically). */
export const OPTIMA_MODE1_STARTER_RULE = {
  id: GlobalAgentRuleId.make("optima-mode1"),
  title: "Optima Review Mode 1 (root threads)",
  scope: "root-only" as const,
  body: [
    "Load the `optima-review` skill and run Mode 1 (`a1 -> a2 -> a1 -> a2` cross-provider `+-+-+` audit) proactively before finalizing non-trivial architecture/platform tradeoffs, multi-package workstream shapes, prior-art research syntheses, empirical/benchmark claims, or proposed contract/invariant changes.",
    "- Choose `a2` from a different model family than your own, respecting repository model restrictions.",
    "- Skip Mode 1 on quick factual lookups, status checks, mid-clarification framing turns, or routine code diffs (use fast Mode 2 static review for code diffs).",
    "- Never trigger recursively from delegated child tasks or subagents.",
  ].join("\n"),
  signal: {
    kind: "delegation" as const,
    crossFamilyOnly: true,
    taskPromptKeywords: ["optima", "mode 1", "round 1", "adversarial"],
    userAskKeywords: ["optima", "mode 1", "cross-provider audit", "adversarial review"],
    userSkipKeywords: [
      "skip optima",
      "no optima",
      "without optima",
      "don't run optima",
      "do not run optima",
      "stop the audit",
      "cancel the audit",
    ],
  },
};
