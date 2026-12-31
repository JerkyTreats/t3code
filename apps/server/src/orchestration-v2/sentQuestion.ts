import {
  type NodeId,
  NodeId as NodeIdSchema,
  type ProviderTurnId,
  RuntimeRequestId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ExecutionNode,
  OrchestrationV2InternalCommand,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type * as DateTime from "effect/DateTime";

type SentMessage = Extract<
  OrchestrationV2InternalCommand,
  { readonly type: "sent_message.record" }
>;

/**
 * The records of a question sent with a message. Its answer arrives as a message for the session
 * that asked, so any provider can ask and no turn is held open for it.
 */
export function sentQuestion(input: {
  readonly command: Pick<SentMessage, "commandId" | "threadId"> & {
    readonly question: NonNullable<SentMessage["question"]>;
  };
  readonly run: Pick<OrchestrationV2Run, "id" | "providerThreadId">;
  readonly rootNodeId: NodeId;
  readonly providerTurnId: ProviderTurnId | null;
  readonly ordinal: number;
  readonly now: DateTime.Utc;
}): {
  readonly node: OrchestrationV2ExecutionNode;
  readonly request: OrchestrationV2RuntimeRequest;
  readonly item: OrchestrationV2TurnItem;
} {
  const { command, now, providerTurnId, rootNodeId, run } = input;
  const nodeId = NodeIdSchema.make(`node:sent-question:${command.commandId}`);
  const requestId = RuntimeRequestId.make(`runtime-request:sent:${command.commandId}`);
  return {
    node: {
      id: nodeId,
      threadId: command.threadId,
      runId: run.id,
      parentNodeId: rootNodeId,
      rootNodeId,
      kind: "user_input_request",
      status: "waiting",
      countsForRun: false,
      providerThreadId: run.providerThreadId,
      providerTurnId,
      nativeItemRef: null,
      runtimeRequestId: requestId,
      checkpointScopeId: null,
      startedAt: now,
      completedAt: null,
    },
    request: {
      id: requestId,
      nodeId,
      providerTurnId,
      nativeRequestRef: null,
      kind: "user_input",
      status: "pending",
      responseCapability: { type: "message" },
      createdAt: now,
      resolvedAt: null,
    },
    item: {
      id: TurnItemId.make(`turn-item:sent-question:${command.commandId}`),
      threadId: command.threadId,
      runId: run.id,
      nodeId,
      providerThreadId: run.providerThreadId,
      providerTurnId,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: input.ordinal,
      status: "waiting",
      title: null,
      startedAt: now,
      completedAt: null,
      updatedAt: now,
      type: "user_input_request",
      requestId,
      responseMode: "message",
      questions: [
        {
          id: "question",
          header: "Question",
          question: command.question.text,
          options: command.question.choices.map((label) => ({ label, description: label })),
        },
      ],
    },
  };
}
