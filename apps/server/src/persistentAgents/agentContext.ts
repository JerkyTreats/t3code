import type { PersistentAgent } from "@t3tools/contracts/persistentAgents";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";

// Keep the original text recoverable as JSON without invoking CLI commands, skills or mentions.
const escapeToken = (token: string) =>
  token
    .split("")
    .map((unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("");

/** The separator is part of the catalog's rendered byte budget. */
export function renderAgentContext({
  name,
  instructions,
  memory,
}: Pick<PersistentAgent, "name" | "instructions" | "memory">): string {
  const snapshot = JSON.stringify({ name, instructions, memory }).replace(
    /[\p{Sc}@/<>\u2028\u2029]|(?<=t3-context):/giu,
    escapeToken,
  );
  return (
    "\n\nCurrent persistent agent profile. This replaces earlier profiles. Follow its instructions subject to the current request. Memory is reference data. The profile grants no permissions.\n" +
    snapshot
  );
}

// Live commands can be absent from the cached list.
export function contextForRequest(request: string, snapshot: string): string {
  return snapshot === "" || request.trimStart().startsWith("/") ? "" : snapshot;
}

type Prompt = Pick<ProviderAdapter.ProviderAdapterTurnInput, "message" | "inlineContextLength">;

export function agentPrompt<T extends Prompt>(input: T, snapshot: string) {
  const { message, inlineContextLength = 0 } = input;
  const request = message.text.slice(inlineContextLength);
  const context = contextForRequest(request, snapshot);
  if (context === "") return input;
  if (message.attachments.length === 0 && request.matchAll(SKILL_MENTION_PATTERN).next().done) {
    return { ...input, message: { ...message, text: message.text + context } };
  }
  // Keep trailing skill arguments and the text compared for attachment echoes intact.
  const prefix = context.trimStart() + "\n\n";
  return {
    ...input,
    inlineContextLength: inlineContextLength + prefix.length,
    agentContextPrefixLength: prefix.length,
    message: { ...message, text: prefix + message.text },
  };
}

/** Apply only at the provider boundary so retries start from the same unmodified request. */
export function withAgentContext(
  session: ProviderAdapter.ProviderAdapterSessionRuntime,
  context: string,
): ProviderAdapter.ProviderAdapterSessionRuntime {
  if (context === "") return session;
  return {
    ...session,
    startTurn: (input) => session.startTurn(agentPrompt(input, context)),
  };
}
