import type {
  OrchestrationV2ConversationMessage,
  ProviderDriverKind,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ThreadCanvasStore from "../canvas/ThreadCanvasStore.ts";
import { withPreviewFileEdits } from "../workspace/PreviewFileEdits.ts";

/** Slash commands need the first line. Keep pending edits for the next user prompt. */
export function turnCanvasDelivery(
  canvas: ThreadCanvasStore.ThreadCanvasStore["Service"],
  threadId: ThreadId,
  message: OrchestrationV2ConversationMessage,
  driver: ProviderDriverKind,
) {
  if (message.createdBy !== "user" || message.text.trimStart().startsWith("/")) {
    return Effect.succeed(ThreadCanvasStore.EMPTY_CANVAS_DELIVERY);
  }
  return canvas
    .deliverToAgent({
      threadId,
      message: message.text,
      picture: driver === "codex" || driver === "claudeAgent",
    })
    .pipe(
      Effect.orElseSucceed(() => ThreadCanvasStore.EMPTY_CANVAS_DELIVERY),
      Effect.flatMap(withPreviewFileEdits(threadId)),
    );
}
