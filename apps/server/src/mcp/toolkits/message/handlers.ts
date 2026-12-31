import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { dispatchFailure, newCommandId } from "../../threadAccess.ts";
import { MessageToolkit } from "./tools.ts";

const handlers = {
  send_to_user: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
      const text = input.question?.text.trim() ?? "";
      const choices = (input.question?.choices ?? []).map((choice) => choice.trim());
      const record = threads.recordSentMessage({
        threadId: thread.threadId,
        commandId: yield* newCommandId(),
        message: input.message,
        ...(text === ""
          ? {}
          : {
              question: { text, choices: [...new Set(choices)].filter((choice) => choice !== "") },
            }),
      });
      if (text !== "") {
        yield* record.pipe(Effect.mapError(dispatchFailure));
        return {
          sentMessage: input.message,
          message:
            "Shown to the user with your question. Don't repeat either. The answer arrives as a message.",
        };
      }
      // The timeline shows the message from this result, whether or not the row could carry it.
      yield* record.pipe(
        Effect.catch((cause) => Effect.logWarning("Could not record a sent message", { cause })),
      );
      return {
        sentMessage: input.message,
        message: "Shown to the user. Don't repeat it.",
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
