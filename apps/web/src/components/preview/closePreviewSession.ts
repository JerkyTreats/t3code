import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PreviewCloseInput, PreviewSessionSnapshot } from "@t3tools/contracts/preview";

import { rendersPreviewTabNatively } from "~/browser/previewRuntime";
import { useClosedViewStore } from "~/closedViewStore";

import {
  applyPreviewDesktopState,
  setPendingPreviewRestoration,
  readThreadPreviewState,
  previewStateLifetimeIsCurrent,
  reserveClosedPreviewTab,
  commitClosedPreviewTab,
  rollbackClosedPreviewTab,
  beginPreviewSessionClose,
  cancelPreviewSessionClose,
  markPreviewSessionClosing,
} from "~/previewStateStore";

interface ClosePreviewSessionInput<E> {
  readonly closePreview: (input: {
    readonly environmentId: EnvironmentId;
    readonly input: PreviewCloseInput;
  }) => Promise<AtomCommandResult<void, E>>;
  readonly snapshot: PreviewSessionSnapshot | null;
  readonly tabId: string;
  readonly threadRef: ScopedThreadRef;
}

export async function closePreviewSession<E>(
  input: ClosePreviewSessionInput<E>,
): Promise<AtomCommandResult<void, E>> {
  const isCurrent = previewStateLifetimeIsCurrent(input.threadRef);
  const current = readThreadPreviewState(input.threadRef);
  const snapshot = current.sessions[input.tabId] ?? input.snapshot;
  const native = rendersPreviewTabNatively(input.threadRef.environmentId, snapshot);
  const canRemember = snapshot !== null && !current.suppressedTabIds.has(input.tabId);
  const reservation =
    snapshot && canRemember && native
      ? reserveClosedPreviewTab(
          input.threadRef,
          snapshot,
          current.desktopByTabId[input.tabId] ?? null,
        )
      : null;
  // Unmounting a webview destroys its page, so a server tab this window renders stays mounted
  // until the server has unloaded it.
  const keepMounted = native && snapshot?.runtime === "server";
  let fallbackTabId: string | undefined;
  if (keepMounted) markPreviewSessionClosing(input.threadRef, input.tabId);
  else fallbackTabId = beginPreviewSessionClose(input.threadRef, input.tabId);
  const rollback = () => {
    if (!isCurrent()) return;
    if (reservation) rollbackClosedPreviewTab(input.threadRef, reservation.reservationId);
    cancelPreviewSessionClose(input.threadRef, snapshot, input.tabId, fallbackTabId);
    const overlay = current.desktopByTabId[input.tabId];
    if (overlay && readThreadPreviewState(input.threadRef).sessions[input.tabId]) {
      applyPreviewDesktopState(input.threadRef, input.tabId, overlay);
      setPendingPreviewRestoration(input.threadRef, input.tabId, {
        zoomFactor: overlay.zoomFactor,
        colorScheme: overlay.colorScheme,
      });
    }
  };
  try {
    const result = await input.closePreview({
      environmentId: input.threadRef.environmentId,
      input: { threadId: input.threadRef.threadId, tabId: input.tabId },
    });
    if (result._tag === "Failure") rollback();
    else if (isCurrent()) {
      if (keepMounted) beginPreviewSessionClose(input.threadRef, input.tabId);
      if (reservation) commitClosedPreviewTab(input.threadRef, reservation.reservationId);
      else if (!native && canRemember && snapshot) {
        useClosedViewStore
          .getState()
          .remember({ kind: "browser", threadRef: input.threadRef, snapshot });
      }
    }
    return result;
  } catch (error) {
    rollback();
    throw error;
  }
}
