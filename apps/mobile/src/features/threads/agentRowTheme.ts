import { agentFaceOf } from "@t3tools/client-runtime/state/agent-face";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";

import {
  flattenThemeColor,
  themeColorWithAlpha,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";

/**
 * The theme with its row surfaces leaning 45% toward an agent's colour: 45% of what each state adds
 * on every row, 8% for a press or hover and 11% for the open thread.
 */
export function agentRowTheme(
  theme: MobileThemeVariables,
  threadId: ThreadId,
): MobileThemeVariables {
  const { color } = agentFaceOf(threadId);
  // A system palette can hand over colours that cannot be mixed here, so those stay as they are.
  const lean = (surface: string, share: number) =>
    /^#[\da-f]{6}$/i.test(surface)
      ? flattenThemeColor(themeColorWithAlpha(color, share), surface)
      : surface;
  return {
    ...theme,
    "--color-row-hover": lean(theme["--color-row-hover"], 0.036),
    "--color-thread-hover": lean(theme["--color-thread-hover"], 0.036),
    "--color-thread-selected": lean(theme["--color-thread-selected"], 0.0495),
  };
}
