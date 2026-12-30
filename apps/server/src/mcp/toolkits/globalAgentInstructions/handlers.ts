import { NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import { utf8ByteLength } from "@t3tools/contracts/globalAgentInstructions";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  compileGlobalAgentInstructions,
  computeGlobalRuleContentDigest,
} from "@t3tools/provider-core/server/globalAgentInstructions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as GlobalAgentRuleAnalyticsService from "../../../globalAgentInstructions/GlobalAgentRuleAnalyticsService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, unavailable } from "../../threadAccess.ts";
import { GlobalAgentInstructionsToolkit } from "./tools.ts";

const verifyEnvironment = Effect.gen(function* () {
  const context = yield* readCaller();
  const environment = yield* Environment.ServerEnvironment;
  const descriptor = yield* environment.getDescriptor;
  if (descriptor.environmentId !== context.scope.environmentId) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This credential belongs to another environment.",
    });
  }
  return context;
});

export const layer = McpToolAccess.toLayer(GlobalAgentInstructionsToolkit, {
  t3_global_instructions_read: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      yield* verifyEnvironment;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const settingsService = yield* Settings.ServerSettingsService;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      const current = yield* settingsService.getSettings.pipe(Effect.mapError(unavailable));
      const thread =
        scope.thread === undefined
          ? null
          : yield* threadManagement.getThreadRecords(scope.thread.threadId, []).pipe(
              Effect.map((projection) => projection.thread),
              Effect.catchCause(() => Effect.succeed(null)),
            );
      const compiled =
        thread === null
          ? null
          : compileGlobalAgentInstructions(current.globalAgentInstructions, thread);
      const activeIds = new Set(compiled?.activeRules.map((rule) => rule.id) ?? []);
      return {
        rootEligible: compiled === null ? null : compiled.rootEligible,
        bundleDigest: compiled === null ? null : compiled.bundleDigest,
        rules: current.globalAgentInstructions.rules.map((rule) => ({
          id: rule.id,
          title: rule.title,
          version: rule.version,
          scope: rule.scope,
          enabled: rule.enabled,
          ruleDigest: computeGlobalRuleContentDigest(rule),
          byteLength: NonNegativeInt.make(utf8ByteLength(rule.body)),
          body: rule.body,
          activeOnThisThread: activeIds.has(rule.id),
        })),
      };
    }),
  ),
  t3_global_instructions_analytics: McpToolAccess.readsHistory(({ ruleId, windowDays }) =>
    Effect.gen(function* () {
      yield* verifyEnvironment;
      const analytics = yield* Effect.serviceOption(
        GlobalAgentRuleAnalyticsService.GlobalAgentRuleAnalyticsService,
      );
      if (Option.isNone(analytics)) {
        return yield* new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: "Global agent rule analytics are unavailable on this server.",
        });
      }
      return yield* analytics.value
        .query({
          ...(ruleId === undefined ? {} : { ruleId }),
          ...(windowDays === undefined ? {} : { windowDays }),
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
});
