import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { applyClaudePromptEffortPrefix, trimMessageText } from "@t3tools/shared/model";

/** Keep authored bytes when structured terminal or preview context travels beside the message. */
export function normalizeReferencedChatPrompt(prompt: string, hasRetainedContext: boolean): string {
  return hasRetainedContext ? prompt : trimMessageText(prompt);
}

/** Keep upstream effort selection and its generated prefix around exact authored bytes. */
export function formatReferencedChatPrompt(
  prompt: string,
  effort: string | null | undefined,
  hasRetainedContext: boolean,
): string {
  const formatted = applyClaudePromptEffortPrefix(prompt, effort);
  if (!hasRetainedContext) return formatted;
  const generatedPrefix = formatted.slice(0, formatted.length - trimMessageText(prompt).length);
  return `${generatedPrefix}${prompt}`;
}

/** Structured V2 context keeps the same authored-byte boundary on sends and queued edits. */
export function hasRetainedChatPromptContext(
  context: OrchestrationMessageContext | null | undefined,
): boolean {
  return (
    context?.records.some(
      (record) =>
        record.kind === "terminal" ||
        record.kind === "element" ||
        record.kind === "preview-annotation",
    ) === true
  );
}
