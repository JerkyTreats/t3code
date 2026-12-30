import { NonNegativeInt, ProviderSessionId } from "@t3tools/contracts/baseSchemas";
import { utf8ByteLength } from "@t3tools/contracts/globalAgentInstructions";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  compileGlobalAgentInstructions,
  computeGlobalRuleContentDigest,
  isGlobalRuleRootEligible,
  resolveEffectiveBundledSkillDigest,
} from "@t3tools/provider-core/server/globalAgentInstructions";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as BundledSkillsService from "../../../globalAgentInstructions/BundledSkillsService.ts";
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
        rules: current.globalAgentInstructions.rules.map((rule) => {
          const bundledSkillDigest = resolveEffectiveBundledSkillDigest(rule.bundledSkillId);
          return {
            id: rule.id,
            title: rule.title,
            version: rule.version,
            scope: rule.scope,
            enabled: rule.enabled,
            ruleDigest: computeGlobalRuleContentDigest(rule),
            byteLength: NonNegativeInt.make(utf8ByteLength(rule.body)),
            ...(rule.bundledSkillId === undefined ? {} : { bundledSkillId: rule.bundledSkillId }),
            ...(bundledSkillDigest === undefined ? {} : { bundledSkillDigest }),
            body: rule.body,
            activeOnThisThread: activeIds.has(rule.id),
          };
        }),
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
  t3_bundled_skill_read: McpToolAccess.reads(({ skillId, digest }) =>
    Effect.gen(function* () {
      yield* verifyEnvironment;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threadManagement = yield* ThreadManagementService.ThreadManagementService;
      if (scope.thread?.subagent === true) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Delegated subagents cannot call t3_bundled_skill_read.",
        });
      }
      // Enforce root eligibility on thread callers so remote delegated children (`delegatedFrom != null`)
      // and non-root threads are also blocked (#11).
      if (scope.thread !== undefined) {
        const callerThread = yield* threadManagement
          .getThreadRecords(scope.thread.threadId, [])
          .pipe(
            Effect.map((projection) => projection.thread),
            Effect.catchCause(() => Effect.succeed(null)),
          );
        if (callerThread === null || callerThread.deletedAt !== null) {
          return yield* new OrchestratorMcpFailure({
            code: "thread_not_found",
            message: "Calling thread is no longer active.",
          });
        }
        if (!isGlobalRuleRootEligible(callerThread)) {
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Only root-eligible threads can call t3_bundled_skill_read.",
          });
        }
      }
      const bundledSkills = yield* Effect.serviceOption(BundledSkillsService.BundledSkillsService);
      if (Option.isNone(bundledSkills)) {
        return yield* new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: "Bundled skills are unavailable on this server.",
        });
      }
      const result = yield* bundledSkills.value
        .readSkill({
          skillId,
          ...(digest === undefined ? {} : { digest }),
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: error.code === "not_found" ? "not_found" : "orchestration_error",
                message: error.message,
              }),
          ),
        );
      // Re-check thread deletion after async skill I/O before recording receipt (#18).
      if (scope.thread !== undefined) {
        const postThread = yield* threadManagement.getThreadRecords(scope.thread.threadId, []).pipe(
          Effect.map((projection) => projection.thread),
          Effect.catchCause(() => Effect.succeed(null)),
        );
        if (postThread !== null && postThread.deletedAt === null) {
          yield* bundledSkills.value.recordReadReceipt({
            threadId: scope.thread.threadId,
            providerSessionId:
              scope.thread.providerSessionId === undefined
                ? null
                : ProviderSessionId.make(scope.thread.providerSessionId),
            skillId: result.skillId,
            skillDigest: result.skillDigest,
          });
        }
      }
      return result;
    }),
  ),
});
