import { createAccessEnvironmentsAtom } from "@t3tools/client-runtime/access-matrix";

import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";

// Fork F17: in-app client inventory and pairing-link streams are removed; access settings only
// consume environment presentations and session state.
/** Who can reach each environment this client knows, for every part of Sharing & access. */
export const accessEnvironmentsAtom = createAccessEnvironmentsAtom({
  presentationsAtom: environmentPresentations.presentationsAtom,
  sessionStateAtom: environmentSession.sessionStateAtom,
});
