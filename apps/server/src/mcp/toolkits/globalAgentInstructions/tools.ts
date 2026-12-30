import {
  BundledSkillDigest,
  BundledSkillId,
  GlobalAgentRuleAnalyticsQuery,
  GlobalAgentRuleAnalyticsReport,
  GlobalAgentRuleId,
  GlobalAgentRuleScope,
  GlobalAgentRuleTitle,
} from "@t3tools/contracts/globalAgentInstructions";
import {
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
} from "@t3tools/contracts/orchestratorMcp";
import { NonNegativeInt, PositiveInt } from "@t3tools/contracts/baseSchemas";
import * as McpSchema from "effect/ai/McpSchema";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ServerEnvironment.ServerEnvironment,
    Settings.ServerSettingsService,
    ThreadManagementService.ThreadManagementService,
  ],
};

/**
 * Agent-visible view of a rule. Intentionally omits owner-only `signal` classifier config so
 * agents cannot inspect analytics scoring keywords.
 */
const AgentVisibleGlobalRule = Schema.Struct({
  id: GlobalAgentRuleId,
  title: GlobalAgentRuleTitle,
  version: PositiveInt,
  scope: GlobalAgentRuleScope,
  enabled: Schema.Boolean,
  ruleDigest: Schema.String,
  byteLength: NonNegativeInt,
  bundledSkillId: Schema.optionalKey(BundledSkillId),
  bundledSkillDigest: Schema.optionalKey(Schema.String),
  body: Schema.String,
  activeOnThisThread: Schema.Boolean,
});

const GlobalInstructionsReadTool = Tool.make("t3_global_instructions_read", {
  ...shared,
  description:
    "Read this environment's versioned global agent instruction rules and which ones apply to this thread. Read-only.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
  }),
  success: Schema.Struct({
    rootEligible: Schema.NullOr(Schema.Boolean),
    bundleDigest: Schema.NullOr(Schema.String),
    rules: Schema.Array(AgentVisibleGlobalRule),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const GlobalInstructionsAnalyticsTool = Tool.make("t3_global_instructions_analytics", {
  ...shared,
  description:
    "Read passive thread-level triage analytics for global agent instruction rules (cohorts by digest, exploratory Wilson intervals, overhead, native overlap). Read-only.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    ruleId: GlobalAgentRuleAnalyticsQuery.fields.ruleId,
    windowDays: GlobalAgentRuleAnalyticsQuery.fields.windowDays,
  }),
  success: GlobalAgentRuleAnalyticsReport,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const BundledSkillReadTool = Tool.make("t3_bundled_skill_read", {
  ...shared,
  description: "Read a T3-bundled skill document by id and optional 64-hex digest. Read-only.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    skillId: BundledSkillId,
    digest: Schema.optionalKey(BundledSkillDigest),
  }),
  success: Schema.Struct({
    skillId: BundledSkillId,
    skillDigest: BundledSkillDigest,
    byteLength: NonNegativeInt,
    content: Schema.String,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromSubagents);

export const GlobalAgentInstructionsToolkit = Toolkit.make(
  GlobalInstructionsReadTool,
  GlobalInstructionsAnalyticsTool,
  BundledSkillReadTool,
);
