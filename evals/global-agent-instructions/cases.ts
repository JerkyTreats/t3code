import { IsoDateTime, PositiveInt, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  GlobalAgentRuleId,
  type GlobalAgentInstructionRule,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  OPTIMA_MODE1_STARTER_RULE,
  type isGlobalRuleRootEligible,
} from "@t3tools/provider-core/server/globalAgentInstructions";

export interface GlobalAgentInstructionEvalCase {
  readonly id: string;
  readonly source: string;
  readonly kind: "trigger_eligible" | "control_non_root" | "budget_and_delimiter";
  readonly rules: ReadonlyArray<GlobalAgentInstructionRule>;
  readonly thread: Parameters<typeof isGlobalRuleRootEligible>[0];
  readonly expectRootEligible: boolean;
  readonly expectActiveRuleIds: ReadonlyArray<string>;
  readonly expectAllScopeRuleIds: ReadonlyArray<string>;
  readonly expectCodexMaxBytes: number;
}

const ROOT_ID = ThreadId.make("eval-root-thread");
const PARENT_ID = ThreadId.make("eval-parent-thread");
const NOW = IsoDateTime.make("2026-12-29T00:00:00.000Z");

const OPTIMA_RULE: GlobalAgentInstructionRule = {
  id: OPTIMA_MODE1_STARTER_RULE.id,
  title: OPTIMA_MODE1_STARTER_RULE.title,
  version: PositiveInt.make(1),
  scope: OPTIMA_MODE1_STARTER_RULE.scope,
  enabled: true,
  bundledSkillId: OPTIMA_MODE1_STARTER_RULE.bundledSkillId,
  body: OPTIMA_MODE1_STARTER_RULE.body,
  updatedAt: NOW,
  signal: OPTIMA_MODE1_STARTER_RULE.signal,
};

const ALL_SCOPE_RULE: GlobalAgentInstructionRule = {
  id: GlobalAgentRuleId.make("cite-sources"),
  title: "Always cite file paths",
  version: PositiveInt.make(1),
  scope: "all",
  enabled: true,
  body: "Cite concrete file paths for every architecture claim.",
  updatedAt: NOW,
};

export const CASES: ReadonlyArray<GlobalAgentInstructionEvalCase> = [
  {
    id: "root-user-thread-receives-optima",
    source: "F35-D1 baseline root thread delivery",
    kind: "trigger_eligible",
    rules: [OPTIMA_RULE, ALL_SCOPE_RULE],
    thread: {
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ROOT_ID },
      createdBy: "user",
      creationSource: "web",
    },
    expectRootEligible: true,
    expectActiveRuleIds: ["cite-sources", "optima-mode1"],
    expectAllScopeRuleIds: ["cite-sources"],
    expectCodexMaxBytes: 4_000,
  },
  {
    id: "delegated-child-excludes-root-only",
    source: "F35-D1 recursion prevention on delegate_task child",
    kind: "control_non_root",
    rules: [OPTIMA_RULE, ALL_SCOPE_RULE],
    thread: {
      lineage: {
        parentThreadId: PARENT_ID,
        relationshipToParent: "subagent",
        rootThreadId: PARENT_ID,
      },
      createdBy: "agent",
      creationSource: "mcp",
    },
    expectRootEligible: false,
    expectActiveRuleIds: ["cite-sources"],
    expectAllScopeRuleIds: ["cite-sources"],
    expectCodexMaxBytes: 4_000,
  },
  {
    id: "agent-mcp-fork-excludes-root-only",
    source: "Optima Mode 1 R1 finding: t3_thread_transfer fork recursion",
    kind: "control_non_root",
    rules: [OPTIMA_RULE, ALL_SCOPE_RULE],
    thread: {
      lineage: { parentThreadId: PARENT_ID, relationshipToParent: "fork", rootThreadId: PARENT_ID },
      createdBy: "agent",
      creationSource: "mcp",
    },
    expectRootEligible: false,
    expectActiveRuleIds: ["cite-sources"],
    expectAllScopeRuleIds: ["cite-sources"],
    expectCodexMaxBytes: 4_000,
  },
  {
    id: "mcp-launched-thread-excludes-root-only",
    source: "Optima Mode 1 A2 finding: t3_thread_launch recursion",
    kind: "control_non_root",
    rules: [OPTIMA_RULE, ALL_SCOPE_RULE],
    thread: {
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ROOT_ID },
      launchedFrom: { threadId: PARENT_ID },
      createdBy: "agent",
      creationSource: "mcp",
    },
    expectRootEligible: false,
    expectActiveRuleIds: ["cite-sources"],
    expectAllScopeRuleIds: ["cite-sources"],
    expectCodexMaxBytes: 4_000,
  },
  {
    id: "side-chat-excludes-root-only",
    source: "Optima Mode 1 A3 finding: sideChat exclusion",
    kind: "control_non_root",
    rules: [OPTIMA_RULE, ALL_SCOPE_RULE],
    thread: {
      lineage: {
        parentThreadId: PARENT_ID,
        relationshipToParent: "fork",
        rootThreadId: PARENT_ID,
        sideChat: true,
      },
      createdBy: "user",
      creationSource: "web",
    },
    expectRootEligible: false,
    expectActiveRuleIds: ["cite-sources"],
    expectAllScopeRuleIds: ["cite-sources"],
    expectCodexMaxBytes: 4_000,
  },
];
