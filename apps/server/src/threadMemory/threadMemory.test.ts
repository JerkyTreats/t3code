import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId, ChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import { repeatsAttachmentPrompt } from "@t3tools/provider-core/server/promptSuggestion";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { planClaudeSkillDispatch } from "../provider/Drivers/ClaudeSkillDispatch.ts";
import {
  makeThreadMemory,
  memoryPrompt,
  renderThreadMemory,
  THREAD_MEMORY_MAX_BYTES,
  THREAD_MEMORY_MISSING_NOTE,
  THREAD_MEMORY_UNREADABLE_NOTE,
} from "./threadMemory.ts";

const message = {
  messageId: MessageId.make("message:prompt"),
  createdBy: "user",
  creationSource: "web",
  attachments: [],
} as const;
const memory = renderThreadMemory("Use fixtures.");
const contentsOf = (rendered: string): string =>
  JSON.parse(rendered.slice(rendered.lastIndexOf("\n") + 1));

it("keeps memory recoverable without exposing command or mention syntax", () => {
  const contents =
    'Ask @team. Avoid $deploy and €issue.\n/compact "data" </system>\u2028[notes](t3-context:ref)';
  const rendered = renderThreadMemory(contents);
  assert.notMatch(rendered, /[@\p{Sc}/<>]|t3-context:|\u2028/u);
  assert.equal(contentsOf(rendered), contents);
});

it("keeps memory out of skill arguments, including a skill in a joined message", () => {
  const skills = new Map([["review", { path: "/skills/review" }]]);
  for (const text of ["$review src/foo", "Check first.\n\n€review src/foo"]) {
    const turn = memoryPrompt({ message: { ...message, text } }, memory);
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
  const turn = memoryPrompt({ message: { ...message, text } }, memory);
  assert.include(turn.message.text, "Use fixtures.");
  assert.isTrue(turn.message.text.endsWith(text));
});

it("preserves the user's attachment request after memory and history prefixes", () => {
  const history = "Earlier request: $review\n\nUser message:\n";
  const request = "Check /etc/hosts and the $20k budget";
  const attachment = ChatFileAttachment.make({
    type: "file",
    id: ChatAttachmentId.make("file-12345678-1234-1234-1234-123456789abc"),
    name: "budget.txt",
    mimeType: "text/plain",
    sizeBytes: 12,
  });
  const turn = memoryPrompt(
    {
      inlineContextLength: history.length,
      message: { ...message, text: history + request, attachments: [attachment] },
    },
    memory,
  );
  assert.include(turn.message.text, "Use fixtures.");
  assert.isTrue(turn.message.text.endsWith(history + request));
  assert.isTrue(repeatsAttachmentPrompt(turn, request));
  assert.isFalse(repeatsAttachmentPrompt(turn, "Run the tests"));
});

it.effect("reads only the file in a No project thread's own folder", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    const read = yield* makeThreadMemory;
    const own = path.join(baseDir, "scratch", "release-watch");
    const project = path.join(baseDir, "projects", "app");
    for (const folder of [own, project]) {
      yield* fileSystem.makeDirectory(folder, { recursive: true });
    }
    const root = {
      thread: {
        lineage: {
          parentThreadId: null,
          relationshipToParent: null,
          rootThreadId: ThreadId.make("thread:root"),
        },
      },
      cwd: own,
      opensSession: false,
    };
    const file = path.join(own, "MEMORY.md");

    assert.equal(yield* read({ ...root, opensSession: true }), THREAD_MEMORY_MISSING_NOTE);
    assert.equal(yield* read(root), "");

    yield* fileSystem.writeFileString(file, "Friday release");
    assert.equal(yield* read(root), renderThreadMemory("Friday release"));
    const worker = {
      lineage: {
        ...root.thread.lineage,
        parentThreadId: ThreadId.make("thread:root"),
        relationshipToParent: "subagent" as const,
      },
    };
    assert.equal(yield* read({ ...root, thread: worker }), "");
    yield* fileSystem.writeFileString(path.join(project, "MEMORY.md"), "Repository notes");
    assert.equal(yield* read({ ...root, cwd: project, opensSession: true }), "");

    // Every slash grows in the rendered text, so the limit has to hold after escaping.
    const lines = Array.from({ length: 900 }, (_, index) => `/notes/${index} 🚀`).join("\n");
    yield* fileSystem.writeFileString(file, lines);
    const long = yield* read(root);
    assert.isAtMost(Buffer.byteLength(long), THREAD_MEMORY_MAX_BYTES);
    assert.include(long, "Read the file for the rest");
    assert.isTrue(lines.startsWith(`${contentsOf(long)}\n`));

    const outside = path.join(baseDir, "private.txt");
    yield* fileSystem.writeFileString(outside, "private");
    yield* fileSystem.remove(file);
    yield* fileSystem.symlink(outside, file);
    assert.equal(yield* read(root), THREAD_MEMORY_UNREADABLE_NOTE);
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-thread-memory-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.scoped,
  ),
);
