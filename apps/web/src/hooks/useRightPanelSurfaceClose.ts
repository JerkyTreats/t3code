import {
  AuthOrchestrationOperateScope,
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
} from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { getTerminalLabel } from "@t3tools/shared/terminalLabelsCopy";
import { useRouter } from "@tanstack/react-router";
import {
  closeConfirmedPreviewHostSurface,
  confirmPreviewHostClose,
  isPreviewHostRouteCurrent,
} from "../components/preview/previewHostActions";
import { useClosedViewStore } from "../closedViewStore";
import { useThreadTerminalActions } from "../components/terminal/useThreadTerminalActions";
import { useMessages } from "gt-react";

import { useOwnerWindow } from "~/lib/ownerWindow";
import { confirmTerminalClose } from "../lib/terminalCloseConfirm";
import { focusPanelTerminalAfterClose } from "../lib/terminalFocus";
import { readLocalApi } from "../localApi";
import { previewStateLifetimeIsCurrent, setActivePreviewTab } from "../previewStateStore";
import {
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "../rightPanelStore";
import { readThreadShell, waitForThreadShellRemoval } from "../state/entities";
import { previewEnvironment } from "../state/preview";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useStableCallback } from "./useStableCallback";

/**
 * Closing releases preview and terminal sessions, and deletes a side chat that never ran.
 * Agent-driven browsers and terminal tabs require confirmation. Each close resolves whether
 * every requested surface closed; F23 closed-tab history records only those.
 */
export function useRightPanelSurfaceClose(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly terminalLabelsById: ReadonlyMap<string, string>;
}) {
  const m = useMessages();
  const { threadRef, terminalLabelsById } = input;
  const router = useRouter();
  const isCurrentHost = () =>
    view !== window
      ? !view.closed
      : isPreviewHostRouteCurrent(threadRef, router.state.matches.at(-1)?.params ?? {});
  const view = useOwnerWindow();
  const closePreview = useAtomCommand(previewEnvironment.close, "preview close");
  const deleteThread = useAtomCommand(threadEnvironment.delete, "side chat delete");
  const canOperatePreview = useEnvironmentScope(
    threadRef?.environmentId ?? null,
    AuthPreviewOperateScope,
  );
  const terminalActions = useThreadTerminalActions(threadRef);
  const storeCloseTerminal = useTerminalUiStateStore((state) => state.closeTerminal);
  const surfaces = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, threadRef).surfaces,
  );

  const releaseSurfaceResources = async (
    ref: ScopedThreadRef,
    surface: RightPanelSurface,
  ): Promise<boolean> => {
    // Without preview access, server state remains until an authorized close or restart.
    if (canOperatePreview && surface.kind === "preview") {
      return closeConfirmedPreviewHostSurface({ threadRef: ref, surface, closePreview });
    }
    if (
      surface.kind === "terminal" &&
      readEnvironmentScope(ref.environmentId, AuthTerminalOperateScope)
    ) {
      for (const terminalId of surface.terminalIds) {
        storeCloseTerminal(ref, terminalId);
        terminalActions.closeTerminalSession(terminalId, ref);
      }
    }
    if (
      surface.kind === "thread" &&
      // Only a side chat the shell still lists is thrown away with its tab; a subagent belongs to
      // its parent's work, and an unlisted side chat is already deleted.
      readThreadShell(scopeThreadRef(ref.environmentId, surface.threadId))?.lineage.sideChat ===
        true &&
      readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)
    ) {
      const sideChatRef = scopeThreadRef(ref.environmentId, surface.threadId);
      // The server keeps a side chat with a run or message. Reopen cannot tell one it deleted from
      // an idle subagent the shell leaves out, so forget the tab once the server has removed it.
      void deleteThread({
        environmentId: ref.environmentId,
        input: { threadId: surface.threadId, onlyIfUnused: true },
      }).then(async (result) => {
        if (result._tag !== "Success" || !(await waitForThreadShellRemoval(sideChatRef))) return;
        useClosedViewStore.getState().forget({ kind: "panel-tab", threadRef: ref, surface });
      });
    }
    return true;
  };
  const closeAfterAgentBrowserConfirmation = (
    toClose: readonly RightPanelSurface[],
    closeSurfaces: () => Promise<boolean>,
  ): Promise<boolean> => {
    if (!threadRef) return Promise.resolve(false);
    const localApi = readLocalApi();
    return confirmPreviewHostClose({
      threadRef,
      surfaces: toClose,
      isCurrent: isCurrentHost,
      confirm: localApi
        ? (message) => localApi.dialogs.confirm(message, { variant: "destructive" })
        : undefined,
      close: closeSurfaces,
    });
  };
  // The active surface closes last so the panel does not flash through it.
  const finishClose = async (toClose: readonly RightPanelSurface[]): Promise<boolean> => {
    if (!threadRef || !isCurrentHost()) return false;
    const sameLifetime = previewStateLifetimeIsCurrent(threadRef);
    const store = useRightPanelStore.getState();
    const { activeSurfaceId, surfaces } = selectThreadRightPanelState(store.byThreadKey, threadRef);
    const openIds = new Set(surfaces.map((surface) => surface.id));
    const ordered = toClose
      .filter((surface) => openIds.has(surface.id))
      .toSorted(
        (left, right) => Number(left.id === activeSurfaceId) - Number(right.id === activeSurfaceId),
      );
    if (ordered.length === 0) return true;
    // Browser surfaces leave the panel before their server close settles.
    const released = await Promise.all(
      ordered.map((surface) => releaseSurfaceResources(threadRef, surface)),
    );
    if (!sameLifetime() || !isCurrentHost()) return false;
    store.closeSurfaces(
      threadRef,
      ordered.filter((_, index) => released[index]).map((surface) => surface.id),
    );
    const nextActiveSurface = selectActiveRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      threadRef,
    );
    if (nextActiveSurface?.kind === "preview" && nextActiveSurface.resourceId) {
      setActivePreviewTab(threadRef, nextActiveSurface.resourceId);
    }
    focusPanelTerminalAfterClose(threadRef, activeSurfaceId);
    return released.every(Boolean);
  };
  const labelFor = (terminalId: string) =>
    terminalLabelsById.get(terminalId) ?? getTerminalLabel(terminalId, m);
  const closeSurfaces = (toClose: readonly RightPanelSurface[]): Promise<boolean> =>
    closeAfterAgentBrowserConfirmation(toClose, async () => {
      if (!threadRef) return false;
      const labels = readEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope)
        ? toClose.flatMap((surface) =>
            surface.kind === "terminal" ? surface.terminalIds.map(labelFor) : [],
          )
        : [];
      const [first, ...rest] = labels;
      if (first === undefined) return finishClose(toClose);
      const sameLifetime = previewStateLifetimeIsCurrent(threadRef);
      if (!(await confirmTerminalClose([first, ...rest], view)) || !sameLifetime()) return false;
      return finishClose(toClose);
    });

  const closeSurface = useStableCallback(async (surface: RightPanelSurface): Promise<boolean> => {
    if (!threadRef) return false;
    if (surface.kind === "preview") return closeSurfaces([surface]);
    if (
      surface.kind !== "terminal" ||
      !readEnvironmentScope(threadRef.environmentId, AuthTerminalOperateScope)
    ) {
      return finishClose([surface]);
    }
    const sameLifetime = previewStateLifetimeIsCurrent(threadRef);
    const otherLabels = surface.terminalIds
      .filter((terminalId) => terminalId !== surface.activeTerminalId)
      .map(labelFor);
    if (
      !(await confirmTerminalClose([labelFor(surface.activeTerminalId), ...otherLabels], view)) ||
      !sameLifetime()
    )
      return false;
    return finishClose([surface]);
  });
  const closeOtherSurfaces = useStableCallback((surface: RightPanelSurface) => {
    void closeSurfaces(surfaces.filter((entry) => entry.id !== surface.id));
  });
  const closeSurfacesToRight = useStableCallback((surface: RightPanelSurface) => {
    const surfaceIndex = surfaces.findIndex((entry) => entry.id === surface.id);
    if (surfaceIndex < 0) return;
    void closeSurfaces(surfaces.slice(surfaceIndex + 1));
  });
  const closeAllSurfaces = useStableCallback(() => {
    void closeSurfaces(surfaces);
  });
  const closeSelectedSurfaces = useStableCallback(closeSurfaces);

  return {
    closeSurface,
    closeSelectedSurfaces,
    closeOtherSurfaces,
    closeSurfacesToRight,
    closeAllSurfaces,
  };
}
