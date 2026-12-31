import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AGENT_EYE_COLOR,
  AGENT_MOVES,
  agentEyes,
  agentFaceOf,
  agentMoveDelayMs,
  agentPreviewOf,
  agentRowMessage,
  leaveAgentPlace,
  resolveAgentMood,
  takeAgentMove,
  type AgentMood,
} from "@t3tools/client-runtime/state/agent-face";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect, useRef, type CSSProperties } from "react";

import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironmentShellStatus } from "../state/shell";
import type { SidebarThreadSummary } from "../types";
import { useUiStateStore } from "../uiStateStore";

/** The attribute and colour that agentFace.css tints a sidebar row with. */
function agentRowSurface(threadId: ThreadId) {
  const [red, green, blue] = agentFaceOf(threadId).rgb;
  return {
    "data-agent-row": "",
    style: { "--agent-r": red, "--agent-g": green, "--agent-b": blue } as CSSProperties,
  };
}

/** What a sidebar row draws for an agent. Null for a thread in a project. */
export function resolveAgentRow(
  thread: SidebarThreadSummary,
  project: EnvironmentProject | null,
  lastVisitedAt: string | null | undefined,
) {
  if (project?.isScratch !== true) return null;
  const visited = { ...thread, lastVisitedAt };
  const preview = agentPreviewOf(visited);
  const mood = resolveAgentMood(visited, preview);
  return { mood, message: agentRowMessage(mood, preview), surface: agentRowSurface(thread.id) };
}

/** An agent's face, which moves once when the agent's own state changes. Size it with a class. */
export function AgentFace(props: {
  threadRef: ScopedThreadRef;
  mood: AgentMood;
  /** Where it is drawn: each place moves by itself. A face without one stays still. */
  place?: "list" | "header" | undefined;
  className?: string | undefined;
}) {
  const { cue, expression, move, writtenAt } = props.mood;
  const live = useEnvironmentShellStatus(props.threadRef.environmentId) === "live";
  const place =
    props.place === undefined ? null : `${props.place}:${scopedThreadKey(props.threadRef)}`;
  const faceRef = useRef<SVGSVGElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notes when the face leaves the screen, so a later mount starts fresh
  useEffect(() => {
    if (place === null) return;
    return () => leaveAgentPlace(place, Date.now());
  }, [place]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays a one-shot animation on the SVG node when the agent's state changes
  useEffect(() => {
    if (place === null) return;
    const owed = takeAgentMove(place, { cue, move, writtenAt }, live, Date.now());
    const face = faceRef.current;
    const view = face?.ownerDocument.defaultView;
    if (owed === null || !face || !view) return;
    if (view.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = view.setTimeout(() => {
      if (!face.checkVisibility({ contentVisibilityAuto: true })) return;
      const { durationMs, frames } = AGENT_MOVES[owed];
      face.animate(
        frames.map((frame) => ({
          offset: frame.at,
          transform: `translateY(${frame.y * 100}%) scale(${frame.scaleX}, ${frame.scaleY}) rotate(${frame.degrees}deg)`,
        })),
        { duration: durationMs, easing: "ease-in-out" },
      );
    }, agentMoveDelayMs(owed));
    return () => view.clearTimeout(timer);
  }, [place, cue, move, writtenAt, live]);

  const { shape, color } = agentFaceOf(props.threadRef.threadId);
  const eyes = agentEyes(shape, expression);
  return (
    <svg
      ref={faceRef}
      aria-hidden
      data-agent-face={expression}
      viewBox="0 0 100 100"
      className={cn("shrink-0 origin-[50%_92%] overflow-visible", props.className)}
    >
      <path d={shape.body} fill={color} />
      <path
        d={eyes.path}
        fill="none"
        stroke={AGENT_EYE_COLOR}
        strokeWidth={eyes.strokeWidth}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** The open agent's face, in place of its project icon in the thread header. */
export function AgentHeaderFace(props: { threadRef: ScopedThreadRef; className?: string }) {
  const thread = useQuietThreadShell(props.threadRef);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(props.threadRef)],
  );
  if (thread === null) return null;
  const visited = {
    ...thread,
    lastVisitedAt: resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt),
  };
  return (
    <AgentFace
      threadRef={scopeThreadRef(thread.environmentId, thread.id)}
      mood={resolveAgentMood(visited, agentPreviewOf(visited))}
      place="header"
      className={props.className}
    />
  );
}
