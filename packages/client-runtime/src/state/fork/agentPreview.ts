import type { EnvironmentThreadShell } from "../models.ts";
import { hasUnseenCompletion } from "../threadStatus.ts";

export interface AgentPreview {
  readonly kind: "question" | "message";
  /** One bounded line of plain text. */
  readonly text: string;
}

export type AgentPreviewThread = Pick<EnvironmentThreadShell, "latestRun"> & {
  readonly lastVisitedAt?: string | null | undefined;
  readonly source: Pick<
    EnvironmentThreadShell["source"],
    "agentMessage" | "lastResultAt" | "latestRunQuiet" | "pendingRuntimeRequest"
  >;
};

/**
 * What an agent asks the user, or last told them since they opened it. An open question stays
 * after a visit. Null for threads in a project.
 */
export function agentPreview(thread: AgentPreviewThread): AgentPreview | null {
  const question = thread.source.pendingRuntimeRequest?.question;
  if (question !== undefined) return { kind: "question", text: question };
  const told = thread.source.agentMessage;
  if (told == null) return null;
  const visited = Date.parse(thread.lastVisitedAt ?? "") >= Date.parse(told.at);
  // Mark unread moves the visit to just before the run ended, which is after its message.
  return visited && !hasUnseenCompletion(thread) ? null : { kind: "message", text: told.text };
}
