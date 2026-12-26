import type { DesktopPreviewBrowserActionEvent } from "@t3tools/contracts/ipc";
import type { KeybindingCommand } from "@t3tools/contracts/keybindings";

export type PreviewAction =
  | "toggle-panel"
  | "new-tab"
  | "close-tab"
  | "reopen-closed"
  | "refresh"
  | "back"
  | "forward"
  | "focus-url"
  | "zoom-in"
  | "zoom-out"
  | "reset-zoom"
  | "find";

const EVENT_NAME = "t3code:preview-action";

/** Fork tab lifecycle shortcuts belong only to a focused native Electron guest. */
export function isNativePreviewTabCommand(command: KeybindingCommand | null): boolean {
  return (
    command === "preview.new" || command === "preview.close" || command === "preview.reopenClosed"
  );
}

export function previewActionForFocusedCommand(
  command: KeybindingCommand | null,
  previewFocused: boolean,
): PreviewAction | null {
  if (!previewFocused) return null;
  switch (command) {
    case "preview.new":
      return "new-tab";
    case "preview.close":
      return "close-tab";
    case "preview.reopenClosed":
      return "reopen-closed";
    case "preview.refresh":
      return "refresh";
    case "preview.focusUrl":
      return "focus-url";
    case "preview.zoomIn":
      return "zoom-in";
    case "preview.zoomOut":
      return "zoom-out";
    case "preview.resetZoom":
      return "reset-zoom";
    case "preview.find":
      return "find";
    default:
      return null;
  }
}

export function previewActionForDesktopBrowserEvent(
  event: DesktopPreviewBrowserActionEvent,
  activePreviewRuntimeTabId: string | null,
  previewFocused: boolean,
): PreviewAction | null {
  if (event.tabId !== activePreviewRuntimeTabId) return null;
  return previewActionForFocusedCommand(event.action, previewFocused);
}

/**
 * An action for the right panel of one window: `view`, which is this page's unless a thread
 * pop-out sends or hears it. Each window's panel belongs to a different thread.
 */
export function dispatchPreviewAction(action: PreviewAction, view?: Window): void {
  if (typeof window === "undefined") return;
  (view ?? window).dispatchEvent(new CustomEvent<PreviewAction>(EVENT_NAME, { detail: action }));
}

export function subscribePreviewAction(
  listener: (action: PreviewAction) => void,
  view?: Window,
): () => void {
  if (typeof window === "undefined") return () => {};
  const target = view ?? window;
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<PreviewAction>).detail;
    if (typeof detail === "string") listener(detail);
  };
  target.addEventListener(EVENT_NAME, handler);
  return () => target.removeEventListener(EVENT_NAME, handler);
}
