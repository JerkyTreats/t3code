import {
  isListedThreadLineage,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
} from "@t3tools/contracts/orchestrationV2";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { makeThreadFolder } from "../threadMemory/threadMemory.ts";
import * as ProjectStore from "./ProjectStore.ts";

export const AGENT_RUN_NOTE =
  "A schedule or webhook started this run. The user is told only what you send with send_to_user; your other text stays in the thread without alerting them. Send a message when there is something they should know, and put anything you need from them in its question. With nothing to tell, end your turn without sending.";

/** Reads whether a turn belongs to an agent, and whether that agent speaks only by sending. */
export const makeReadAgentRun = Effect.gen(function* () {
  const threadFolder = yield* makeThreadFolder;
  const projects = yield* ProjectStore.ProjectStoreV2;

  return Effect.fn("AgentRuns.read")(function* (input: {
    readonly thread: Pick<OrchestrationV2AppThread, "lineage" | "projectId">;
    readonly cwd: string | null;
    readonly message: Pick<OrchestrationV2ConversationMessage, "scheduledTaskId">;
    /** A command reaches the provider without notes, so the agent would not learn the rule. */
    readonly slashCommand: boolean;
    readonly session: Pick<
      ProviderAdapter.ProviderAdapterSessionRuntime,
      "driver" | "providerSession"
    >;
  }) {
    if (input.cwd === null || !isListedThreadLineage(input.thread.lineage)) return undefined;
    if ((yield* threadFolder(input.cwd)) === null) return undefined;
    // Turn into project keeps the agent's folder as the project's root.
    const project = yield* projects
      .get(input.thread.projectId)
      .pipe(Effect.orElseSucceed(() => Option.none<ProjectStore.ProjectRow>()));
    if (Option.isSome(project) && (yield* threadFolder(project.value.workspaceRoot)) !== null) {
      return undefined;
    }
    return {
      repliesBySending:
        input.message.scheduledTaskId !== undefined &&
        !input.slashCommand &&
        // Some registry agents accept T3's MCP server and never offer its tools.
        input.session.driver !== "acpRegistry" &&
        input.session.providerSession.capabilities.tools.supportsMcpTools,
    };
  });
});
