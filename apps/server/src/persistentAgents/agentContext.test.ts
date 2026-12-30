import { assert, it } from "@effect/vitest";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId, ChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import { repeatsAttachmentPrompt } from "@t3tools/provider-core/server/promptSuggestion";

import { planClaudeSkillDispatch } from "../provider/Drivers/ClaudeSkillDispatch.ts";
import { agentPrompt, renderAgentContext } from "./agentContext.ts";

const message = {
  messageId: MessageId.make("message:prompt"),
  createdBy: "user",
  creationSource: "web",
  attachments: [],
} as const;
const snapshot = renderAgentContext({ name: "Review", instructions: "", memory: "Use fixtures." });

it("keeps profile values recoverable without exposing command or mention syntax", () => {
  const profile = {
    name: "Review @team",
    instructions: "Avoid $deploy and €issue.\n/compact",
    memory: 'Quoted "data" </system>\u2028[notes](t3-context:ref)',
  };
  const rendered = renderAgentContext(profile);
  assert.notMatch(rendered, /[@\p{Sc}/<>]|t3-context:|\u2028/u);
  assert.deepEqual(JSON.parse(rendered.slice(rendered.lastIndexOf("\n") + 1)), profile);
});

it("keeps the profile out of skill arguments, including a skill in a joined message", () => {
  const skills = new Map([["review", { path: "/skills/review" }]]);
  for (const text of ["$review src/foo", "Check first.\n\n€review src/foo"]) {
    const turn = agentPrompt({ message: { ...message, text } }, snapshot);
    assert.include(turn.message.text, "Use fixtures.");
    assert.isTrue(turn.message.text.endsWith(text));
    assert.equal(
      planClaudeSkillDispatch(turn.message.text, skills)?.commandText,
      "/review src/foo",
    );
  }
});

it("delivers memory for shell variables without invoking a command", () => {
  const text = "Explain why $PATH is empty";
  const turn = agentPrompt({ message: { ...message, text } }, snapshot);
  assert.include(turn.message.text, "Use fixtures.");
  assert.isTrue(turn.message.text.endsWith(text));
});

it("preserves the user's attachment request after profile and history prefixes", () => {
  const history = "Earlier request: $review\n\nUser message:\n";
  const request = "Check /etc/hosts and the $20k budget";
  const attachment = ChatFileAttachment.make({
    type: "file",
    id: ChatAttachmentId.make("file-12345678-1234-1234-1234-123456789abc"),
    name: "budget.txt",
    mimeType: "text/plain",
    sizeBytes: 12,
  });
  const turn = agentPrompt(
    {
      inlineContextLength: history.length,
      message: { ...message, text: history + request, attachments: [attachment] },
    },
    snapshot,
  );
  assert.include(turn.message.text, "Use fixtures.");
  assert.isTrue(turn.message.text.endsWith(history + request));
  assert.isTrue(repeatsAttachmentPrompt(turn, request));
  assert.isFalse(repeatsAttachmentPrompt(turn, "Run the tests"));
});
