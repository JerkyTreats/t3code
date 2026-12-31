import { assert, describe, it } from "@effect/vitest";
import { ScheduledTaskId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";

import { threadShellFromProjection } from "../src/orchestration-v2/ProjectionStore.ts";
import { CodexProviderCapabilities } from "../src/orchestration-v2/Adapters/CodexAdapterSupport.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const model = (instance: string) => ({
  instanceId: ProviderInstanceId.make(instance),
  model: "test-model",
});

describe("Spec: How an agent speaks and asks", () => {
  const story = Story.make({
    name: "agent-speaking",
    memory: "",
    defaultModel: model("codex"),
    providers: {
      codex: { driver: "codex" },
      // Runs without T3's tools, so it cannot call send_to_user.
      bare: {
        driver: "codex",
        capabilities: { tools: { ...CodexProviderCapabilities.tools, supportsMcpTools: false } },
      },
    },
  });
  const hourly = { freshContext: true, scheduledTaskId: ScheduledTaskId.make("task:hourly") };
  const RULE = /The user is told only what you send with send_to_user/;

  const at = (value: DateTime.Utc | string | null | undefined) =>
    value == null ? null : DateTime.formatIso(DateTime.makeUnsafe(value));

  /** Checks the stored row and the same row built from the whole thread. */
  const row = (
    t: ThreadId,
    check: (
      shell: Pick<
        OrchestrationV2ThreadShell,
        | "agentMessage"
        | "createdAt"
        | "latestAssistantResponseAt"
        | "latestPublishedResponseAt"
        | "latestRunCompletedAt"
        | "latestRunQuiet"
        | "pendingRuntimeRequest"
      >,
    ) => void,
  ) => [
    Story.shell(t, (shell) => check(shell)),
    Story.projection(t, (projection) => check(threadShellFromProjection(projection))),
  ];

  /** An agent whose last answer to the user was "Cleaned up", one minute into the story. */
  const agent = (t: ThreadId, instance = "codex") => [
    Story.when(Thread.create(t, { ownFolder: true, modelSelection: model(instance) })),
    Story.when(Thread.send(t, "watch the disk")),
    Story.turnStarts(t, /^(?![\s\S]*send_to_user)[\s\S]*watch the disk/),
    Story.advance("1 minute"),
    Story.emit(Provider.assistantMessage(t, "**Cleaned up** the [logs](https://example.com).")),
    Story.emit(Provider.turnCompleted(t)),
  ];
  const check = (t: ThreadId) => [
    Story.advance("1 hour"),
    Story.when(Thread.send(t, "check the disk", hourly)),
  ];
  const checkStarts = (t: ThreadId, text: RegExp = RULE) => [
    ...check(t),
    Story.turnStarts(t, text),
  ];
  const sends = (
    t: ThreadId,
    message: string,
    question?: { readonly text: string; readonly choices: ReadonlyArray<string> },
  ) => [
    Story.when(Thread.recordSent(t, message, question)),
    Story.emit(
      Provider.turnItem(t, {
        id: `sent:${message}`,
        type: "dynamic_tool",
        status: "completed",
        toolName: "mcp__t3-code__send_to_user",
        input: {},
        output: { sentMessage: message },
      }),
    ),
  ];
  const saysAndEnds = (t: ThreadId, text: string) => [
    Story.advance("1 minute"),
    Story.emit(Provider.assistantMessage(t, text)),
    Story.emit(Provider.turnCompleted(t)),
  ];
  const DAY = "1970-01-01T";

  it.effect("a routine run that sends nothing leaves the agent's row alone", () => {
    const t = Thread.ref("agent-nothing-new");
    const silent = Thread.ref("agent-always-silent");
    const alone = (runs: number) => [
      ...row(t, (shell) => {
        assert.isTrue(shell.latestRunQuiet);
        assert.equal(at(shell.latestAssistantResponseAt), `${DAY}00:01:00.000Z`);
        assert.equal(at(shell.latestPublishedResponseAt), `${DAY}00:01:00.000Z`);
        assert.deepEqual(shell.agentMessage, {
          text: "Cleaned up the logs.",
          at: `${DAY}00:01:00.000Z`,
        });
      }),
      // The text stays in the timeline.
      Story.projection(t, (projection) => {
        const said = projection.messages.filter((message) => message.text === "Nothing new.");
        assert.lengthOf(said, runs);
        assert.equal(at(projection.thread.lastResultAt), at(projection.runs[0]?.completedAt));
      }),
    ];
    return story(
      ...agent(t),
      ...checkStarts(t),
      ...saysAndEnds(t, "Nothing new."),
      ...alone(1),
      ...checkStarts(t),
      ...saysAndEnds(t, "Nothing new."),
      ...alone(2),
      // A failed check still shows.
      ...checkStarts(t),
      Story.emit(
        Provider.turnFailed(t, {
          message: "Provider failed",
          class: "provider_error",
          code: "provider_failed",
        }),
      ),
      Story.shell(t, (shell) => {
        assert.equal(shell.status, "failed");
        assert.isFalse(shell.latestRunQuiet);
      }),

      // An agent that never told the user anything keeps the place it was created in.
      Story.when(Thread.create(silent, { ownFolder: true })),
      ...checkStarts(silent),
      ...saysAndEnds(silent, "Nothing new."),
      ...checkStarts(silent),
      ...saysAndEnds(silent, "Nothing new."),
      ...row(silent, (shell) => {
        assert.isTrue(shell.latestRunQuiet);
        assert.isNull(shell.agentMessage);
        assert.equal(at(shell.latestAssistantResponseAt), at(shell.createdAt));
      }),
    );
  });

  it.effect("a sent message moves the agent's row once", () => {
    const t = Thread.ref("agent-sends");
    const moved = (quiet: boolean) =>
      row(t, (shell) => {
        assert.equal(shell.latestRunQuiet, quiet);
        assert.equal(at(shell.latestAssistantResponseAt), `${DAY}01:01:00.000Z`);
        assert.deepEqual(shell.agentMessage, {
          text: "The disk is 92% full.",
          at: `${DAY}01:01:00.000Z`,
          unprompted: true,
        });
      });
    return story(
      ...agent(t),
      ...checkStarts(t),
      ...sends(t, "The disk is `92%` full."),
      ...moved(false),
      ...saysAndEnds(t, "Told the user."),
      ...moved(false),
      ...checkStarts(t),
      ...saysAndEnds(t, "Nothing new."),
      ...moved(true),
      // A bare reply is about what the user was told, never about the silent run's text.
      Story.when(Thread.send(t, "clean it")),
      Story.turnStarts(
        t,
        /^(?![\s\S]*(?:Nothing new|Told the user))[\s\S]*The disk is `92%` full\.[\s\S]*User message:\nclean it/,
      ),
      ...saysAndEnds(t, "Freed 40 GB."),
      ...row(t, (shell) => {
        assert.isFalse(shell.latestRunQuiet);
        assert.equal(shell.agentMessage?.text, "Freed 40 GB.");
        assert.equal(at(shell.latestAssistantResponseAt), shell.agentMessage?.at);
      }),
    );
  });

  it.effect("a sent question waits for its answer, which goes to the session that asked", () => {
    const t = Thread.ref("agent-asks");
    const asks = (open: boolean) =>
      row(t, (shell) => {
        assert.equal(shell.pendingRuntimeRequest?.kind, open ? "user_input" : undefined);
        assert.equal(shell.pendingRuntimeRequest?.blocking, open ? false : undefined);
        assert.equal(
          shell.pendingRuntimeRequest?.question,
          open ? "Delete the old logs?" : undefined,
        );
        assert.equal(at(shell.latestAssistantResponseAt), `${DAY}01:01:00.000Z`);
      });
    return story(
      ...agent(t),
      ...checkStarts(t),
      ...sends(t, "The disk is full.", {
        text: "Delete the *old* logs?",
        choices: ["Delete", "Keep"],
      }),
      ...asks(true),
      ...saysAndEnds(t, "Asked the user."),
      ...asks(true),
      ...checkStarts(t),
      ...saysAndEnds(t, "Still waiting."),
      ...asks(true),
      Story.when(Thread.answer(t, "Delete")),
      Story.turnStarts(t, /Delete the \*old\* logs\?\nDelete\n/),
      Story.projection(t, ({ runs, turnItems }) => {
        assert.equal(runs[3]?.providerThreadId, runs[1]?.providerThreadId);
        assert.notEqual(runs[3]?.providerThreadId, runs[2]?.providerThreadId);
        const asked = turnItems.find((item) => item.type === "user_input_request");
        assert.deepEqual(
          asked?.type === "user_input_request"
            ? asked.questions[0]?.options.map((option) => option.label)
            : [],
          ["Delete", "Keep"],
        );
      }),
      ...saysAndEnds(t, "Deleted them."),
      ...row(t, (shell) => {
        assert.isNull(shell.pendingRuntimeRequest);
        assert.isFalse(shell.latestRunQuiet);
        assert.equal(shell.agentMessage?.text, "Deleted them.");
      }),
    );
  });

  it.effect("only a scheduled run that was told the rule stays quiet", () => {
    const bare = Thread.ref("agent-without-tools");
    const project = Thread.ref("project-thread");
    const joined = Thread.ref("agent-joined");
    const command = Thread.ref("agent-slash-command");
    const spoke = (t: ThreadId, text: string | null) =>
      row(t, (shell) => {
        assert.isFalse(shell.latestRunQuiet);
        assert.equal(at(shell.latestAssistantResponseAt), at(shell.latestRunCompletedAt));
        assert.equal(shell.agentMessage?.text ?? null, text);
      });
    const NO_RULE = /^(?![\s\S]*send_to_user)[\s\S]*check the disk/;
    return story(
      ...agent(bare, "bare"),
      ...checkStarts(bare, NO_RULE),
      ...saysAndEnds(bare, "The disk is full."),
      ...spoke(bare, "The disk is full."),

      Story.runningTurn(project, "watch the disk"),
      Story.emit(Provider.turnCompleted(project)),
      ...checkStarts(project, NO_RULE),
      ...saysAndEnds(project, "The disk is full."),
      ...spoke(project, null),

      // The user joined this run, so its text is a conversation again.
      ...agent(joined),
      ...checkStarts(joined),
      Story.when(Thread.steer(joined, "what is it doing?")),
      Story.call(Provider.steerTurn, { threadId: joined }),
      Story.succeed(Provider.steerTurn),
      ...saysAndEnds(joined, "Reading sizes."),
      ...spoke(joined, "Reading sizes."),

      // A command reaches the provider without notes.
      ...agent(command),
      Story.advance("1 hour"),
      Story.when(Thread.send(command, "/check", hourly)),
      Story.turnStarts(command, "/check"),
      ...saysAndEnds(command, "The disk is full."),
      ...spoke(command, "The disk is full."),
    );
  });
});
