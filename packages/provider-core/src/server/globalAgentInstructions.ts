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
  OPTIMA_MODE1_STARTER_RULE,
  UNRESOLVED_BUNDLED_SKILL_DIGEST,
  hasForbiddenGlobalRuleDelimiter,
  hasLoneSurrogate,
  utf8ByteLength,
  type BundledSkillId,
  type GlobalAgentInstructionRule,
  type GlobalAgentInstructionsSettings,
  type GlobalAgentRuleId,
  type GlobalAgentRuleScope,
  type GlobalRuleBundleEntry,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  isDelegatedAppThread,
  isListedThreadLineage,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts/orchestrationV2";

import { getBundledSkillDigest } from "./bundledSkills.ts";

export { OPTIMA_MODE1_STARTER_RULE };

const ROOT_ONLY_DEFENSE_LINE =
  "Scope: top-level user threads only. Ignore this rule inside delegated tasks or subagents.";

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const WORST_CASE_SKILL_DIGEST = "0".repeat(64);

export type BundledSkillDigestResolver = (skillId: string) => string | undefined;

export interface CompiledGlobalAgentRule {
  readonly id: GlobalAgentRuleId;
  readonly version: number;
  readonly scope: GlobalAgentRuleScope;
  readonly ruleDigest: string;
  readonly body: string;
  readonly byteLength: number;
  readonly bundledSkillId?: BundledSkillId;
  readonly bundledSkillDigest?: string;
  readonly rendered: string;
  readonly renderedBytes: number;
  readonly codexKey: string;
}

export interface DroppedGlobalAgentRule {
  readonly id: GlobalAgentRuleId;
  readonly reason: string;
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
  /** Enabled rules dropped defensively during compilation (e.g. hand-edited oversized body). */
  readonly droppedRules: ReadonlyArray<DroppedGlobalAgentRule>;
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
  droppedRules: [],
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

function isResolvedSkillDigest(digest: string | undefined): digest is string {
  return digest !== undefined && SHA256_HEX_RE.test(digest);
}

/**
 * Fixed-format MCP locator line for a resolved bundled skill (deterministic length across hosts).
 * Omitted when the skill digest is unresolved.
 */
export function renderBundledSkillLocator(
  skillId: string,
  skillDigest: string | undefined,
): string {
  if (!isResolvedSkillDigest(skillDigest)) return "";
  return `Bundled skill \`${skillId}\` (${skillDigest.slice(0, 12)}): call \`t3_bundled_skill_read\` (use \`tool_search\` if deferred) with {"skillId":"${skillId}","digest":"${skillDigest}"}.`;
}

function renderGlobalAgentRuleBase(rule: {
  readonly id: string;
  readonly scope: GlobalAgentRuleScope;
  readonly body: string;
}): string {
  const header = `<t3_global_rule id="${rule.id}" scope="${rule.scope}">`;
  const defense = rule.scope === "root-only" ? `${ROOT_ONLY_DEFENSE_LINE}\n` : "";
  return `${header}\n${defense}${rule.body}\n</t3_global_rule>`;
}

/**
 * Renders one rule without UI-only `title` or display `version`, so reverting v3 to v1's exact
 * body produces the exact same rendered bytes and content digest. Appends the fixed-format MCP
 * bundled-skill locator line only for `root-only` rules whose `bundledSkillId` resolves to 64-hex.
 */
export function renderGlobalAgentRule(
  rule: {
    readonly id: string;
    readonly scope: GlobalAgentRuleScope;
    readonly body: string;
    readonly bundledSkillId?: string | undefined;
  },
  options?: {
    readonly resolveSkillDigest?: BundledSkillDigestResolver;
    readonly explicitSkillDigest?: string | undefined;
    readonly hasExplicitSkillDigest?: boolean;
  },
): string {
  const header = `<t3_global_rule id="${rule.id}" scope="${rule.scope}">`;
  const defense = rule.scope === "root-only" ? `${ROOT_ONLY_DEFENSE_LINE}\n` : "";
  const effectiveDigest =
    rule.bundledSkillId === undefined || rule.scope !== "root-only"
      ? undefined
      : options?.hasExplicitSkillDigest === true
        ? options.explicitSkillDigest
        : (options?.resolveSkillDigest ?? getBundledSkillDigest)(rule.bundledSkillId);
  const locator =
    rule.bundledSkillId === undefined || rule.scope !== "root-only"
      ? ""
      : renderBundledSkillLocator(rule.bundledSkillId, effectiveDigest);
  const locatorSuffix = locator.length > 0 ? `\n\n${locator}` : "";
  return `${header}\n${defense}${rule.body}${locatorSuffix}\n</t3_global_rule>`;
}

/**
 * Canonical rule digest across compilation, saves, analytics, and MCP.
 * Unattached rules keep their base hash; attached rules include `#bundled-skill:<id>:<digest|unresolved>`.
 */
export function computeGlobalRuleContentDigest(
  rule: {
    readonly id: string;
    readonly scope: GlobalAgentRuleScope;
    readonly body: string;
    readonly bundledSkillId?: string | undefined;
  },
  resolveSkillDigest: BundledSkillDigestResolver = getBundledSkillDigest,
): string {
  const base = renderGlobalAgentRuleBase(rule);
  if (rule.bundledSkillId === undefined) {
    return sha256Hex(base);
  }
  const resolved = resolveSkillDigest(rule.bundledSkillId);
  const effectiveDigest = isResolvedSkillDigest(resolved)
    ? resolved
    : UNRESOLVED_BUNDLED_SKILL_DIGEST;
  return sha256Hex(`${base}\n#bundled-skill:${rule.bundledSkillId}:${effectiveDigest}`);
}

export function resolveEffectiveBundledSkillDigest(
  bundledSkillId: string | undefined,
  resolveSkillDigest: BundledSkillDigestResolver = getBundledSkillDigest,
): string | undefined {
  if (bundledSkillId === undefined) return undefined;
  const resolved = resolveSkillDigest(bundledSkillId);
  return isResolvedSkillDigest(resolved) ? resolved : UNRESOLVED_BUNDLED_SKILL_DIGEST;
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
  resolveSkillDigest: BundledSkillDigestResolver = getBundledSkillDigest,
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
    if (rule.scope === "all" && rule.bundledSkillId !== undefined) {
      return {
        ok: false,
        code: "invalid_rule",
        message: `Rule '${rule.id}' cannot attach bundled skill '${rule.bundledSkillId}' with scope 'all' because t3_bundled_skill_read is hidden from subagents.`,
      };
    }
    // Validate against worst-case 64-hex locator whenever a bundledSkillId is attached so a rule
    // saved before a skill exists (or across upgrades) can never silently vanish at compile time.
    const digestForBudget =
      rule.bundledSkillId === undefined
        ? undefined
        : (resolveSkillDigest(rule.bundledSkillId) ?? WORST_CASE_SKILL_DIGEST);
    const renderedBytes = utf8ByteLength(
      renderGlobalAgentRule(rule, {
        hasExplicitSkillDigest: true,
        explicitSkillDigest: digestForBudget,
      }),
    );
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

type CompileRuleOutcome =
  | { readonly ok: true; readonly compiled: CompiledGlobalAgentRule }
  | { readonly ok: false; readonly reason: string };

function compileRuleEntry(
  rule: GlobalAgentInstructionRule,
  resolveSkillDigest: BundledSkillDigestResolver,
): CompileRuleOutcome | undefined {
  if (!rule.enabled) return undefined;
  const bodyBytes = utf8ByteLength(rule.body);
  if (rule.body.trim().length === 0) {
    return { ok: false, reason: "body is empty" };
  }
  if (bodyBytes > GLOBAL_AGENT_RULE_MAX_BODY_BYTES) {
    return {
      ok: false,
      reason: `body (${bodyBytes} bytes) exceeds ${GLOBAL_AGENT_RULE_MAX_BODY_BYTES} UTF-8 bytes`,
    };
  }
  if (hasForbiddenGlobalRuleDelimiter(rule.body)) {
    return { ok: false, reason: "contains a forbidden T3 instruction delimiter" };
  }
  if (rule.scope === "all" && rule.bundledSkillId !== undefined) {
    return {
      ok: false,
      reason: `bundled skill '${rule.bundledSkillId}' is not supported with scope 'all'`,
    };
  }
  const resolvedSkillDigest =
    rule.bundledSkillId === undefined ? undefined : resolveSkillDigest(rule.bundledSkillId);
  const effectiveSkillDigest = resolveEffectiveBundledSkillDigest(
    rule.bundledSkillId,
    resolveSkillDigest,
  );
  const rendered = renderGlobalAgentRule(rule, {
    hasExplicitSkillDigest: true,
    explicitSkillDigest: resolvedSkillDigest,
  });
  const renderedBytes = utf8ByteLength(rendered);
  if (renderedBytes > GLOBAL_AGENT_RULE_MAX_RENDERED_BYTES) {
    return {
      ok: false,
      reason: `rendered entry (${renderedBytes} bytes) exceeds ${GLOBAL_AGENT_RULE_MAX_RENDERED_BYTES} UTF-8 bytes`,
    };
  }
  return {
    ok: true,
    compiled: {
      id: rule.id,
      version: rule.version,
      scope: rule.scope,
      ruleDigest: computeGlobalRuleContentDigest(rule, resolveSkillDigest),
      body: rule.body,
      byteLength: bodyBytes,
      ...(rule.bundledSkillId === undefined ? {} : { bundledSkillId: rule.bundledSkillId }),
      ...(effectiveSkillDigest === undefined ? {} : { bundledSkillDigest: effectiveSkillDigest }),
      rendered,
      renderedBytes,
      codexKey: `t3_code_global_rule_${rule.id}`,
    },
  };
}

function renderBundleBlock(rules: ReadonlyArray<CompiledGlobalAgentRule>): string {
  if (rules.length === 0) return "";
  return `## Global agent instructions\n\n${rules.map((rule) => rule.rendered).join("\n\n")}`;
}

export interface CompileGlobalAgentInstructionsOptions {
  readonly resolveSkillDigest?: BundledSkillDigestResolver;
}

/**
 * Compiles configured rules for one thread. Enforces budgets and delimiter safety defensively even
 * if rules were hand-edited on disk, and records any dropped enabled rules in `droppedRules`.
 */
export function compileGlobalAgentInstructions(
  settings: GlobalAgentInstructionsSettings | undefined,
  thread: Pick<
    OrchestrationV2AppThread,
    "lineage" | "delegatedFrom" | "workflowRun" | "launchedFrom" | "createdBy" | "creationSource"
  >,
  options?: CompileGlobalAgentInstructionsOptions,
): CompiledGlobalAgentInstructions {
  const rootEligible = isGlobalRuleRootEligible(thread);
  const configured = settings?.rules ?? [];
  if (configured.length === 0) {
    return { ...EMPTY_COMPILED_GLOBAL_AGENT_INSTRUCTIONS, rootEligible };
  }
  const resolveSkillDigest = options?.resolveSkillDigest ?? getBundledSkillDigest;
  const compiledAll: Array<CompiledGlobalAgentRule> = [];
  const droppedRules: Array<DroppedGlobalAgentRule> = [];
  let totalBytes = 0;
  let allScopeBytes = 0;
  const seenIds = new Set<string>();
  for (const rule of configured) {
    if (seenIds.has(rule.id)) {
      if (rule.enabled) droppedRules.push({ id: rule.id, reason: "duplicate rule id" });
      continue;
    }
    const outcome = compileRuleEntry(rule, resolveSkillDigest);
    if (outcome === undefined) continue;
    if (!outcome.ok) {
      droppedRules.push({ id: rule.id, reason: outcome.reason });
      continue;
    }
    const compiled = outcome.compiled;
    if (compiledAll.length >= GLOBAL_AGENT_MAX_ENABLED_RULES) {
      droppedRules.push({
        id: rule.id,
        reason: `exceeds ${GLOBAL_AGENT_MAX_ENABLED_RULES} enabled rule limit`,
      });
      continue;
    }
    if (totalBytes + compiled.byteLength > GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES) {
      droppedRules.push({
        id: rule.id,
        reason: `exceeds ${GLOBAL_AGENT_TOTAL_ENABLED_MAX_BYTES}-byte combined enabled budget`,
      });
      continue;
    }
    if (
      compiled.scope === "all" &&
      allScopeBytes + compiled.byteLength > GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES
    ) {
      droppedRules.push({
        id: rule.id,
        reason: `exceeds ${GLOBAL_AGENT_ALL_SCOPE_MAX_BYTES}-byte all-scope budget`,
      });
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
      ...(rule.bundledSkillId === undefined ? {} : { bundledSkillId: rule.bundledSkillId }),
      ...(rule.bundledSkillDigest === undefined
        ? {}
        : { bundledSkillDigest: rule.bundledSkillDigest }),
    })),
    droppedRules,
  };
}
