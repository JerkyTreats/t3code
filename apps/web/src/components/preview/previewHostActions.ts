import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { DesktopPreviewBrowserActionEventSchema } from "@t3tools/contracts/ipc";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useEffectEvent } from "react";

import { rendersPreviewTabNatively } from "~/browser/previewRuntime";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { isPreviewFocused } from "~/lib/previewFocus";
import {
  previewStateLifetimeIsCurrent,
  readThreadPreviewState,
  setActivePreviewTab,
} from "~/previewStateStore";
import {
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { useComposerDraftStore } from "~/composerDraftStore";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { closePreviewSession } from "./closePreviewSession";
import { agentControlledBrowserCloseConfirmation } from "../ChatView.logic";
import {
  previewActionForDesktopBrowserEvent,
  subscribePreviewAction,
  type PreviewAction,
} from "./previewActionBus";

/** Whether the live route still shows the chat host for `threadRef`, read at action time. */
export function isPreviewHostRouteCurrent(
  threadRef: ScopedThreadRef | null,
  params: Partial<Record<"environmentId" | "threadId" | "draftId", string | undefined>>,
): boolean {
  const current = resolveThreadRouteTarget(params);
  if (!threadRef || !current) return false;
  return current.kind === "server"
    ? scopedThreadKey(current.threadRef) === scopedThreadKey(threadRef)
    : useComposerDraftStore.getState().getDraftIdByRef(threadRef) === current.draftId;
}

export function readFocusedPreviewHost(threadRef: ScopedThreadRef | null) {
  if (!threadRef || !isPreviewFocused()) return null;
  const panel = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef);
  const surface = selectActiveRightPanelSurface(
    useRightPanelStore.getState().byThreadKey,
    threadRef,
  );
  if (!panel.isOpen || surface?.kind !== "preview") return null;
  const state = readThreadPreviewState(threadRef);
  const tabId = surface.resourceId;
  if (
    !rendersPreviewTabNatively(
      threadRef.environmentId,
      tabId === null ? null : state.sessions[tabId],
    )
  )
    return null;
  if (tabId !== null && (!state.sessions[tabId] || state.activeTabId !== tabId)) return null;
  const runtimeTabId =
    tabId === null ? null : previewRuntimeTabId(threadRef, state.serverEpoch, tabId);
  const element = document.activeElement;
  if (!(element instanceof HTMLElement)) return null;
  if (element.tagName.toLowerCase() === "webview") {
    if (runtimeTabId === null || element.dataset.previewTab !== runtimeTabId) return null;
  } else if (
    element.closest<HTMLElement>("[data-thread-key]")?.dataset.threadKey !==
    scopedThreadKey(threadRef)
  )
    return null;
  return { threadRef, surface, runtimeTabId };
}

const isDesktopPreviewBrowserActionEvent = Schema.is(DesktopPreviewBrowserActionEventSchema);

export function previewDesktopActionForCurrentHost(
  event: unknown,
  threadRef: ScopedThreadRef | null,
): PreviewAction | null {
  if (!isDesktopPreviewBrowserActionEvent(event)) return null;
  const host = readFocusedPreviewHost(threadRef);
  return host ? previewActionForDesktopBrowserEvent(event, host.runtimeTabId, true) : null;
}

/** Confirmation owns no close reservation; only an accepted, still-current request may mutate. */
export async function confirmPreviewHostClose(input: {
  threadRef: ScopedThreadRef;
  surfaces: readonly RightPanelSurface[];
  isCurrent: () => boolean;
  confirm: ((message: string) => Promise<boolean>) | undefined;
  close: () => Promise<boolean>;
}): Promise<boolean> {
  const sameLifetime = previewStateLifetimeIsCurrent(input.threadRef);
  const isCurrent = () => sameLifetime() && input.isCurrent();
  if (!isCurrent()) return false;
  const message = agentControlledBrowserCloseConfirmation(
    input.surfaces,
    readThreadPreviewState(input.threadRef).desktopByTabId,
  );
  if (message && (!input.confirm || !(await input.confirm(message).catch(() => false))))
    return false;
  if (!isCurrent()) return false;
  const live = selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    input.threadRef,
  );
  if (!input.surfaces.every((surface) => live.surfaces.some((entry) => entry.id === surface.id)))
    return false;
  return input.close();
}

/** Both indexes advance before awaiting the server, so another admitted close sees the next tab. */
export async function closeConfirmedPreviewHostSurface<E>(input: {
  threadRef: ScopedThreadRef;
  surface: Extract<RightPanelSurface, { kind: "preview" }>;
  closePreview: Parameters<typeof closePreviewSession<E>>[0]["closePreview"];
}): Promise<boolean> {
  const { threadRef, surface } = input;
  const panel = useRightPanelStore.getState();
  if (
    !selectThreadRightPanelState(panel.byThreadKey, threadRef).surfaces.some(
      (entry) => entry.id === surface.id,
    )
  )
    return false;
  const sameLifetime = previewStateLifetimeIsCurrent(threadRef);
  const closePanelSurface = () => {
    panel.closeSurface(threadRef, surface.id);
    // Panel order owns the visible successor; session recency can choose a different tab.
    const successor = selectActiveRightPanelSurface(
      useRightPanelStore.getState().byThreadKey,
      threadRef,
    );
    if (successor?.kind === "preview" && successor.resourceId !== null)
      setActivePreviewTab(threadRef, successor.resourceId);
  };
  const tabId = surface.resourceId;
  if (tabId === null) {
    closePanelSurface();
    return true;
  }
  const snapshot = readThreadPreviewState(threadRef).sessions[tabId] ?? null;
  // Releasing the session prunes its tab; closing the surface first keeps it a user close.
  closePanelSurface();
  const closing = closePreviewSession({
    threadRef,
    tabId,
    snapshot,
    closePreview: input.closePreview,
  });
  const restoreSurface = () => {
    if (!sameLifetime() || !readThreadPreviewState(threadRef).sessions[tabId]) return;
    useRightPanelStore.getState().openBrowser(threadRef, tabId);
    setActivePreviewTab(threadRef, tabId);
  };
  try {
    const result = await closing;
    if (result._tag === "Failure") {
      restoreSurface();
      return false;
    }
    return sameLifetime();
  } catch (error) {
    restoreSurface();
    throw error;
  }
}

export function guardPreviewHostMutation<Input, A, E>(
  mutation: (input: Input) => Promise<AtomCommandResult<A, E>>,
  canDispatch: () => boolean,
  isSameLifetime?: () => boolean,
) {
  return async (input: Input): Promise<AtomCommandResult<A, E>> => {
    if (!canDispatch()) return AsyncResult.failure(Cause.interrupt());
    const result = await mutation(input);
    // Route navigation affects admission, never the acknowledgement of dispatched work.
    // Legacy creation owners still need an explicit lifetime-only result fence.
    return !isSameLifetime || isSameLifetime() ? result : AsyncResult.failure(Cause.interrupt());
  };
}

/** The route admits actions; this second live check protects mounted or transitioning chat hosts. */
export function usePreviewHostActions(input: {
  view?: Window;
  threadRef: ScopedThreadRef | null;
  isCurrent: () => boolean;
  toggle: () => void;
  create: () => void;
  close: () => Promise<unknown>;
  reopen: () => Promise<unknown>;
  onError: (error: unknown) => void;
}) {
  const handle = useEffectEvent((action: PreviewAction) => {
    if (!input.isCurrent()) return;
    if (action === "toggle-panel") {
      input.toggle();
      return;
    }
    if ((input.view && input.view !== window) || !readFocusedPreviewHost(input.threadRef)) return;
    switch (action) {
      case "new-tab":
        input.create();
        return;
      case "close-tab":
        void input.close().catch(input.onError);
        return;
      case "reopen-closed":
        void input.reopen().catch(input.onError);
        return;
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the preview action bus while the chat host is mounted
  useEffect(() => subscribePreviewAction(handle, input.view), [input.view]);
}
