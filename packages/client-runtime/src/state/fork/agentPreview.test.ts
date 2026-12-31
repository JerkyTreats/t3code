import { RunId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { agentPreviewOf } from "./agentFace.ts";
import { agentPreview, type AgentPreviewThread } from "./agentPreview.ts";

const time = (minute: number) => `2026-01-01T00:0${minute}:00.000Z`;

const agent = (
  lastVisitedAt: string,
  source: Partial<AgentPreviewThread["source"]> = {},
): AgentPreviewThread => ({
  latestRun: {
    runId: RunId.make("run"),
    status: "completed",
    requestedAt: time(0),
    startedAt: time(0),
    completedAt: time(3),
  } as AgentPreviewThread["latestRun"],
  lastVisitedAt,
  source: {
    agentMessage: { text: "The disk is full.", at: time(2) },
    pendingRuntimeRequest: null,
    latestRunQuiet: false,
    ...source,
  },
});

describe("agentPreview", () => {
  it("shows a message until the agent is opened, and again once marked unread", () => {
    const message = { kind: "message", text: "The disk is full." };
    expect(agentPreview(agent(time(1)))).toEqual(message);
    expect(agentPreview(agent(time(4)))).toBeNull();
    // Mark unread puts the visit one millisecond before the run ended.
    expect(agentPreview(agent("2026-01-01T00:02:59.999Z"))).toEqual(message);
  });

  it("keeps an open question after a visit", () => {
    expect(
      agentPreview(
        agent(time(4), {
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("request"),
            kind: "user_input",
            createdAt: DateTime.makeUnsafe(time(2)),
            question: "Delete the old logs?",
          },
        }),
      ),
    ).toEqual({ kind: "question", text: "Delete the old logs?" });
  });

  it("tells the face whether the agent spoke up by itself", () => {
    const told = { text: "The disk is full.", at: time(2) };
    expect(agentPreviewOf(agent(time(1)))).toEqual({ ...told, unprompted: false });
    expect(agentPreviewOf(agent(time(1), { agentMessage: { ...told, unprompted: true } }))).toEqual(
      { ...told, unprompted: true },
    );
    expect(agentPreviewOf(agent(time(4)))).toBeUndefined();
  });

  it("is empty on a thread in a project", () => {
    expect(agentPreview(agent(time(1), { agentMessage: null }))).toBeNull();
  });
});
