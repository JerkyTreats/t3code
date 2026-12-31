import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  agentFaceOf,
  leaveAgentPlace,
  resolveAgentMood,
  takeAgentMove,
  type AgentPreview,
} from "./agentFace.ts";

type MoodInput = Parameters<typeof resolveAgentMood>[0];

const minute = (value: number) => `2026-01-01T00:0${value}:00.000Z`;

const thread = (change: Partial<MoodInput> = {}): MoodInput => ({
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  runtime: null,
  latestRun: null,
  lastVisitedAt: minute(0),
  latestUserAuthoredMessageAt: minute(0),
  ...change,
});

const run = (id: string, status: "completed" | "failed", completedAt: string) =>
  ({ runId: RunId.make(id), status, completedAt }) as NonNullable<MoodInput["latestRun"]>;

const done = (change: Partial<MoodInput> = {}) =>
  thread({ latestRun: run("run-1", "completed", minute(1)), ...change });

describe("agentFaceOf", () => {
  it.each([
    ["thread-1", "paint-brush", "rgb(236, 72, 153)"],
    ["thread-2", "bunny", "rgb(242, 56, 75)"],
    ["thread-3", "lightbulb", "rgb(31, 191, 104)"],
  ])("keeps the face %s has always had", (id, shape, color) => {
    const face = agentFaceOf(ThreadId.make(id));
    expect([face.shape.id, face.color]).toEqual([shape, color]);
  });
});

describe("takeAgentMove", () => {
  /** The move each step draws, in order, for one face. */
  const movesOf = (
    place: string,
    steps: ReadonlyArray<{
      readonly thread: MoodInput;
      readonly preview?: AgentPreview;
      readonly live?: boolean;
      /** Seconds the face spent unmounted before this step. */
      readonly after?: number;
    }>,
  ) => {
    let now = 0;
    return steps.map((step) => {
      if (step.after !== undefined) {
        leaveAgentPlace(place, now);
        now += step.after * 1_000;
      }
      const mood = resolveAgentMood(step.thread, step.preview);
      return takeAgentMove(place, mood, step.live ?? true, now);
    });
  };
  const asking = thread({ hasPendingUserInput: true, latestRun: run("run-2", "completed", "") });

  it("moves once for a result, and holds still when the user marks it unread again", () => {
    const read = done({ lastVisitedAt: minute(2) });
    expect(
      movesOf("result", [{ thread: thread() }, { thread: done() }, { thread: done() }]),
    ).toEqual([null, "hop", null]);
    expect(movesOf("result", [{ thread: read }, { thread: done() }])).toEqual([null, null]);
  });

  it("stays still for what happened before the list was live", () => {
    expect(
      movesOf("first-load", [
        { thread: thread(), live: false },
        { thread: done(), live: true },
        { thread: done(), live: false },
        { thread: asking, live: true },
      ]),
    ).toEqual([null, null, null, null]);
  });

  it("moves once when its row changes section, and not when it is opened later", () => {
    expect(movesOf("section", [{ thread: thread() }, { thread: done(), after: 0 }])).toEqual([
      null,
      "hop",
    ]);
    expect(movesOf("section", [{ thread: done(), after: 0 }])).toEqual([null]);
    expect(movesOf("reopened", [{ thread: thread() }, { thread: done(), after: 60 }])).toEqual([
      null,
      null,
    ]);
  });

  it("does not repeat a result when later checks find nothing", () => {
    const checked = done({
      latestRun: run("run-9", "completed", minute(9)),
      source: {
        pendingRuntimeRequest: null,
        latestRunQuiet: true,
        lastResultAt: { epochMilliseconds: Date.parse(minute(1)) },
      } as unknown as NonNullable<MoodInput["source"]>,
    });
    expect(
      movesOf("quiet", [{ thread: thread() }, { thread: done() }, { thread: checked }]),
    ).toEqual([null, "hop", null]);
  });

  it("tells a question, a failure, a message of its own and the user's reply apart", () => {
    const failed = thread({
      runtime: { status: "failed" } as NonNullable<MoodInput["runtime"]>,
      latestRun: run("run-3", "failed", minute(3)),
    });
    expect(
      movesOf("kinds", [
        { thread: thread() },
        { thread: asking },
        { thread: failed },
        {
          thread: done(),
          preview: { text: "The date moved.", at: minute(1), unprompted: true },
        },
        { thread: thread({ latestUserAuthoredMessageAt: minute(5) }) },
      ]),
    ).toEqual([null, "shake", "slump", "doubleHop", "nod"]);
  });
});
