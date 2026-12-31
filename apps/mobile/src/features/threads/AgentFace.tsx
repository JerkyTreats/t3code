import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  AGENT_EYE_COLOR,
  AGENT_MOVES,
  agentEyes,
  agentFaceOf,
  agentMoveDelayMs,
  leaveAgentPlace,
  takeAgentMove,
  type AgentMood,
  type AgentMove,
  type AgentMoveFrame,
} from "@t3tools/client-runtime/state/agent-face";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { environmentShell } from "../../state/shell";
import { steadyShellsHoldingAtom } from "../../state/threads";

const tracksOf = (frames: ReadonlyArray<AgentMoveFrame>) => ({
  at: frames.map((frame) => frame.at),
  y: frames.map((frame) => frame.y),
  scaleX: frames.map((frame) => frame.scaleX),
  scaleY: frames.map((frame) => frame.scaleY),
  degrees: frames.map((frame) => frame.degrees),
});
const TRACKS: Readonly<Record<AgentMove, ReturnType<typeof tracksOf>>> = {
  doubleHop: tracksOf(AGENT_MOVES.doubleHop.frames),
  hop: tracksOf(AGENT_MOVES.hop.frames),
  shake: tracksOf(AGENT_MOVES.shake.frames),
  slump: tracksOf(AGENT_MOVES.slump.frames),
  nod: tracksOf(AGENT_MOVES.nod.frames),
};

/** An agent's face, which moves once when the agent's own state changes. */
export function AgentFace(props: {
  readonly threadRef: ScopedThreadRef;
  readonly mood: AgentMood;
  readonly size: number;
  /** Drawn in grey, for a settled agent. */
  readonly grey?: boolean;
  /** For a sample row, which has no agent behind it. */
  readonly still?: boolean;
}) {
  const { size, still = false } = props;
  const { cue, expression, move, writtenAt } = props.mood;
  const place = `list:${scopedThreadKey(props.threadRef)}`;
  const status = useAtomValue(environmentShell.statusAtom(props.threadRef.environmentId));
  const holding = useAtomValue(steadyShellsHoldingAtom);
  const live = !still && status === "live" && !holding;
  const reduceMotion = useReducedMotion();
  const playing = useSharedValue<AgentMove>("nod");
  const progress = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notes when the face leaves the screen and stops its native animation
  useEffect(
    () => () => {
      leaveAgentPlace(place, Date.now());
      // A recycled row must not finish another agent's move.
      progress.set(1);
    },
    [place, progress],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays a one-shot native animation when the agent's state changes
  useEffect(() => {
    const owed = takeAgentMove(place, { cue, move, writtenAt }, live, Date.now());
    if (owed === null || reduceMotion) return;
    playing.set(owed);
    progress.set(0);
    progress.set(
      withDelay(
        agentMoveDelayMs(owed),
        withTiming(1, {
          duration: AGENT_MOVES[owed].durationMs,
          easing: Easing.inOut(Easing.ease),
        }),
      ),
    );
  }, [place, cue, move, writtenAt, live, reduceMotion, playing, progress]);

  const moveStyle = useAnimatedStyle(() => {
    const track = TRACKS[playing.get()];
    const now = progress.get();
    return {
      transform: [
        { translateY: interpolate(now, track.at, track.y) * size },
        { scaleX: interpolate(now, track.at, track.scaleX) },
        { scaleY: interpolate(now, track.at, track.scaleY) },
        { rotate: `${interpolate(now, track.at, track.degrees)}deg` },
      ],
    };
  });

  const { shape, rgb, color } = agentFaceOf(props.threadRef.threadId);
  const grey = Math.round(0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
  const eyes = agentEyes(shape, expression);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      <Animated.View style={[{ transformOrigin: "50% 92%" }, moveStyle]}>
        <Svg width={size} height={size} viewBox="0 0 100 100" accessible={false}>
          <Path d={shape.body} fill={props.grey ? `rgb(${grey}, ${grey}, ${grey})` : color} />
          <Path
            d={eyes.path}
            fill="none"
            stroke={AGENT_EYE_COLOR}
            strokeWidth={eyes.strokeWidth}
            strokeLinecap="round"
          />
        </Svg>
      </Animated.View>
    </View>
  );
}
