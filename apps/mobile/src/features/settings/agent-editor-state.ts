import type { PersistentAgentDraft } from "@t3tools/client-runtime/state/persistent-agents";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { scopedProjectKey } from "../../lib/scopedEntities";

/** Keep the editor mounted under its original key through reconnects and permission retries. */
export function agentEditorAccess(
  scope: ScopedProjectRef,
  connected: readonly Pick<ScopedProjectRef, "environmentId">[],
  status: {
    readonly focused: boolean;
    readonly synced: boolean;
    readonly allowed: boolean;
    readonly denied: boolean;
  },
) {
  if (status.denied) return null;
  return {
    key: scopedProjectKey(scope.environmentId, scope.projectId),
    ready:
      status.focused &&
      status.synced &&
      status.allowed &&
      connected.some((target) => target.environmentId === scope.environmentId),
  };
}

/** Back, Cancel and changing checkout all leave the same draft, including while offline. */
export function agentEditorExit(state: {
  readonly draft: PersistentAgentDraft | null;
  readonly busy: boolean;
}) {
  const { draft, busy } = state;
  if (!draft) return "leave";
  if (busy) return "wait";
  const saved = draft.existing;
  const changed =
    draft.name !== (saved?.name ?? "") ||
    draft.homeThreadId !== (saved?.homeThreadId ?? null) ||
    draft.instructions !== (saved?.instructions ?? "") ||
    draft.memory !== (saved?.memory ?? "") ||
    draft.allowDelegation !== (saved?.allowDelegation ?? false);
  return changed ? "confirm" : "leave";
}
