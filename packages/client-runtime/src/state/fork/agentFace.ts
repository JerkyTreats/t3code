import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";

import type { EnvironmentThreadShell } from "../models.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
} from "../threadStatus.ts";
import { AGENT_SHAPES, type AgentShape } from "./agentFaceShapes.ts";
import { agentPreview, type AgentPreviewThread } from "./agentPreview.ts";

/** Mid shades that read on light and dark lists. No greys: a row's tint has to show. */
const AGENT_COLORS = [
  [255, 106, 26],
  [242, 56, 75],
  [248, 160, 28],
  [139, 92, 246],
  [31, 191, 104],
  [20, 179, 165],
  [192, 122, 74],
  [236, 72, 153],
  [59, 139, 245],
] as const;

export const AGENT_EYE_COLOR = "#151515";

export interface AgentFace {
  readonly shape: AgentShape;
  readonly rgb: readonly [red: number, green: number, blue: number];
  readonly color: string;
}

/** An agent's face, picked from its thread ID so every client draws the same one. */
export function agentFaceOf(threadId: ThreadId): AgentFace {
  // FNV-1a: cheap, and spreads ids that differ in one character.
  let hash = 0x811c9dc5;
  for (let index = 0; index < threadId.length; index += 1) {
    hash = Math.imul(hash ^ threadId.charCodeAt(index), 0x01000193);
  }
  const pick = hash >>> 0;
  const shape = AGENT_SHAPES[pick % AGENT_SHAPES.length]!;
  const rgb = AGENT_COLORS[Math.floor(pick / AGENT_SHAPES.length) % AGENT_COLORS.length]!;
  return { shape, rgb, color: `rgb(${rgb.join(", ")})` };
}

export type AgentExpression = "neutral" | "happy" | "waiting" | "stuck";

const round = (value: number) => Math.round(value * 100) / 100;

/** Both eyes as one round-capped stroke, in the shape's 100 by 100 box. */
export function agentEyes(
  { eyes }: AgentShape,
  expression: AgentExpression,
): { readonly path: string; readonly strokeWidth: number } {
  const width = 5.8 * eyes.scale;
  const height = 15.95 * eyes.scale;
  const left = eyes.x - eyes.spacing / 2;
  const right = eyes.x + eyes.spacing / 2;
  const line = (x: number, dx: number, dy: number) =>
    `M${round(x - dx)} ${round(eyes.y - dy)}L${round(x + dx)} ${round(eyes.y + dy)}`;
  const reach = width * 0.66;
  switch (expression) {
    case "neutral": {
      const half = (height - width) / 2;
      return { path: line(left, 0, half) + line(right, 0, half), strokeWidth: round(width) };
    }
    case "happy": {
      const half = width * 0.72;
      const base = round(eyes.y + height * 0.1);
      const peak = round(eyes.y - height * 0.42);
      const arc = (x: number) =>
        `M${round(x - half)} ${base}Q${round(x)} ${peak} ${round(x + half)} ${base}`;
      return { path: arc(left) + arc(right), strokeWidth: round(width * 0.6) };
    }
    case "waiting": {
      // Both eyes tip the same way, like a tilted head.
      const tip = reach * 0.2;
      const path = line(left, reach, tip) + line(right, reach, tip);
      return { path, strokeWidth: round(width * 0.54) };
    }
    case "stuck": {
      // The outer ends drop, which reads as worried.
      const drop = reach * 0.45;
      const path = line(left, reach, -drop) + line(right, reach, drop);
      return { path, strokeWidth: round(width * 0.54) };
    }
  }
}

/** What an agent last told or asked the user. */
export interface AgentPreview {
  readonly text: string;
  readonly at: string;
  /** The agent spoke up by itself, such as from a scheduled check, rather than in reply. */
  readonly unprompted: boolean;
}

/** The open question or unread message an agent has for the user. */
export function agentPreviewOf(thread: AgentPreviewThread): AgentPreview | undefined {
  const preview = agentPreview(thread);
  if (preview === null) return undefined;
  const { agentMessage, pendingRuntimeRequest } = thread.source;
  return preview.kind === "question"
    ? {
        text: preview.text,
        at:
          pendingRuntimeRequest == null ? "" : DateTime.formatIso(pendingRuntimeRequest.createdAt),
        unprompted: false,
      }
    : {
        text: preview.text,
        at: agentMessage?.at ?? "",
        unprompted: agentMessage?.unprompted === true,
      };
}

export type AgentMove = "doubleHop" | "hop" | "shake" | "slump" | "nod";

export interface AgentMood {
  readonly expression: AgentExpression;
  /** Names what the agent asks, tells or failed at. Null while it has nothing for the user. */
  readonly cue: string | null;
  readonly move: AgentMove | null;
  /** When the user last wrote to it. */
  readonly writtenAt: string | null;
}

type AgentMoodInput = ThreadListRowStatusInput &
  Pick<EnvironmentThreadShell, "latestUserAuthoredMessageAt">;

export function resolveAgentMood(thread: AgentMoodInput, preview?: AgentPreview): AgentMood {
  const writtenAt = thread.latestUserAuthoredMessageAt ?? null;
  const runId = thread.latestRun?.runId ?? "";
  switch (resolveThreadListRowStatus(thread)) {
    case "approval":
    case "input":
    case "action": {
      const cue = `ask:${thread.source?.pendingRuntimeRequest?.id ?? runId}`;
      return { expression: "waiting", cue, move: "shake", writtenAt };
    }
    case "failed":
    case "limited":
      return { expression: "stuck", cue: `failed:${runId}`, move: "slump", writtenAt };
    case "ready": {
      if (!hasUnseenCompletion(thread)) break;
      if (preview?.unprompted === true) {
        return { expression: "happy", cue: `told:${preview.at}`, move: "doubleHop", writtenAt };
      }
      // Silent checks after a result start new runs, so the result's own time names it.
      const resultAt =
        thread.source?.latestRunQuiet === true
          ? thread.source.lastResultAt?.epochMilliseconds
          : Date.parse(thread.latestRun?.completedAt ?? "");
      return { expression: "happy", cue: `done:${resultAt}`, move: "hop", writtenAt };
    }
  }
  return { expression: "neutral", cue: null, move: null, writtenAt };
}

/** The message that takes the line under an agent's title, until the user has dealt with it. */
export function agentRowMessage(mood: AgentMood, preview: AgentPreview | undefined): string | null {
  return preview !== undefined && mood.cue !== null ? preview.text : null;
}

/** What moves a face, apart from the expression it holds. */
export type AgentMotionCue = Pick<AgentMood, "cue" | "move" | "writtenAt">;

/** What one drawn face remembers, so each change moves it once. */
export interface AgentMotionMemory {
  readonly cue: string | null;
  /** The last result it moved for: marking a thread unread again must not replay it. */
  readonly told: string | null;
  readonly writtenAt: string | null;
}

/**
 * The move a face owes for its new mood. The first live mood is a silent baseline, so opening the
 * app or reconnecting never replays what already happened.
 */
export function nextAgentMove(
  memory: AgentMotionMemory | undefined,
  mood: AgentMotionCue,
  live: boolean,
): { readonly memory: AgentMotionMemory | undefined; readonly move: AgentMove | null } {
  if (!live) return { memory: undefined, move: null };
  const asks = mood.cue?.startsWith("ask:") === true;
  const next = {
    cue: mood.cue,
    told: mood.cue === null || asks ? (memory?.told ?? null) : mood.cue,
    writtenAt: mood.writtenAt,
  };
  if (memory === undefined) return { memory: next, move: null };
  if (mood.cue !== null && mood.cue !== memory.cue && mood.cue !== memory.told) {
    return { memory: next, move: mood.move };
  }
  const wrote =
    mood.writtenAt !== null &&
    (memory.writtenAt === null || Date.parse(mood.writtenAt) > Date.parse(memory.writtenAt));
  return { memory: next, move: wrote ? "nod" : null };
}

/** Longer than a row takes to remount in another section, shorter than reopening a list. */
const REMOUNT_MS = 1_000;
const motionMemory = new Map<string, AgentMotionMemory & { readonly leftAt: number | null }>();

/**
 * {@link nextAgentMove} for one place a face is drawn. The memory outlives the component for a
 * moment, so a row that changes section moves once, and one that comes back later stays still.
 */
export function takeAgentMove(
  place: string,
  mood: AgentMotionCue,
  live: boolean,
  now: number,
): AgentMove | null {
  const kept = motionMemory.get(place);
  const isCurrent = kept !== undefined && (kept.leftAt === null || now - kept.leftAt < REMOUNT_MS);
  const { memory, move } = nextAgentMove(isCurrent ? kept : undefined, mood, live);
  if (memory === undefined) motionMemory.delete(place);
  else motionMemory.set(place, { ...memory, leftAt: null });
  return move;
}

/** Call when a face unmounts. */
export function leaveAgentPlace(place: string, now: number) {
  const kept = motionMemory.get(place);
  if (kept !== undefined) motionMemory.set(place, { ...kept, leftAt: now });
}

export interface AgentMoveFrame {
  readonly at: number;
  /** Travel as a share of the face's height; up is negative. */
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly degrees: number;
}

const REST = { y: 0, scaleX: 1, scaleY: 1, degrees: 0 };
const frame = (at: number, change: Partial<AgentMoveFrame> = {}): AgentMoveFrame => ({
  ...REST,
  ...change,
  at,
});

interface AgentMotion {
  readonly durationMs: number;
  readonly frames: ReadonlyArray<AgentMoveFrame>;
}

/** Each plays once, eased in and out as a whole, around the bottom of the face. */
export const AGENT_MOVES: Readonly<Record<AgentMove, AgentMotion>> = {
  doubleHop: {
    durationMs: 640,
    frames: [
      frame(0),
      frame(0.12, { scaleX: 1.1, scaleY: 0.86 }),
      frame(0.32, { y: -0.375, scaleX: 0.95, scaleY: 1.07 }),
      frame(0.5, { scaleX: 1.07, scaleY: 0.9 }),
      frame(0.67, { y: -0.21, scaleX: 0.98, scaleY: 1.03 }),
      frame(0.85, { scaleX: 1.03, scaleY: 0.96 }),
      frame(1),
    ],
  },
  hop: {
    durationMs: 420,
    frames: [
      frame(0),
      frame(0.18, { scaleX: 1.08, scaleY: 0.88 }),
      frame(0.5, { y: -0.25, scaleX: 0.96, scaleY: 1.05 }),
      frame(0.82, { scaleX: 1.04, scaleY: 0.95 }),
      frame(1),
    ],
  },
  shake: {
    durationMs: 560,
    frames: [
      frame(0),
      frame(0.16, { degrees: -13 }),
      frame(0.36, { degrees: 11 }),
      frame(0.56, { degrees: -8 }),
      frame(0.76, { degrees: 5 }),
      frame(1),
    ],
  },
  slump: {
    durationMs: 620,
    frames: [
      frame(0),
      frame(0.35, { scaleX: 1.1, scaleY: 0.8, degrees: -5 }),
      frame(0.7, { scaleX: 1.1, scaleY: 0.8, degrees: -5 }),
      frame(1),
    ],
  },
  nod: {
    durationMs: 260,
    frames: [frame(0), frame(0.45, { scaleX: 1.07, scaleY: 0.86 }), frame(1)],
  },
};

/** All but a failure also move the row up the list, so the face waits for it to land. */
export const agentMoveDelayMs = (move: AgentMove) => (move === "slump" ? 0 : 190);
