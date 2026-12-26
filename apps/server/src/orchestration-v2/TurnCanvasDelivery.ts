import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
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
