import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { KeybindingCommand } from "@t3tools/contracts/keybindings";
import type { AnyRouter } from "@tanstack/react-router";
import { msg, mSource, type M } from "gt-react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { isPreviewAvailableFor } from "../browser/previewRuntime";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  dispatchPreviewAction,
  isNativePreviewTabCommand,
  previewActionForFocusedCommand,
} from "../components/preview/previewActionBus";
import {
  previewDesktopActionForCurrentHost,
  readFocusedPreviewHost,
} from "../components/preview/previewHostActions";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { isBrowserSurfaceFocused, isPanelFindAvailable } from "../lib/previewFocus";
import {
  resolveScopedNewThreadProjectRef,
  shouldCreateNewThreadInCurrentProject,
} from "../components/Sidebar.logic";
import {
  createNewThreadHandler,
  readLastUsedProjectKey,
  resolveDefaultProjectRef,
} from "../hooks/useHandleNewThread";
import { createScratchProjectActions } from "../hooks/useScratchProject";
import { getClientSettings } from "../hooks/useSettings";
import { startNewThreadFromContext } from "../lib/chatThreadActions";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import {
  pickableProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { isRightPanelOpen, selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScopeKeys,
} from "../sidebarProjectGrouping";
import { readProjects, readThreadShell } from "../state/entities";
import { defaultProjectFallbackReadyAtom } from "../state/projects";
import { readPagePanelRef } from "../state/pagePanel";
import { environmentPresentations } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { readEnvironmentScope } from "../state/session";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { type CommandHandler, type CommandHandlers, registerCommands } from "./dispatcher";

const CHAT_ROUTE_ID = "/_chat";

/**
 * New-thread and preview commands, live while a chat route is showing and no
 * modal page (Settings, Usage) covers it. Everything is read at event time, so
 * the scope is registered once instead of re-registering on every store change.
 */
export function installChatRouteCommands(router: AnyRouter, m: M = mSource): () => void {
  const handleNewThread = createNewThreadHandler(router);
  const scratch = createScratchProjectActions({
    environments: () =>
      [...appAtomRegistry.get(environmentPresentations.presentationsAtom)].map(
        ([environmentId, presentation]) => ({ ...presentation, environmentId }),
      ),
    primaryEnvironmentId: () => appAtomRegistry.get(primaryEnvironmentIdAtom),
    registry: appAtomRegistry,
    handleNewThread,
  });

  const readRouteTarget = () => resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
  const readRouteThreadRef = () => {
    const target = readRouteTarget();
    return target?.kind === "server" ? target.threadRef : null;
  };
  const readRouteEnvironmentId = () => {
    const target = readRouteTarget();
    if (!target) return null;
    return target.kind === "server"
      ? target.threadRef.environmentId
      : (useComposerDraftStore.getState().getDraftSession(target.draftId)?.environmentId ?? null);
  };
  const readPreviewOpen = () => {
    const threadRef = readRouteThreadRef();
    // Store-only on purpose: the URL-aware arbitration lives in ChatView's
    // preview toggle, which the action bus reaches.
    return threadRef
      ? selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef) === "preview"
      : false;
  };
  const readThreadContext = () => {
    const lastUsedProjectKey = readLastUsedProjectKey();
    const target = readRouteTarget();
    const drafts = useComposerDraftStore.getState();
    const activeThread = target?.kind === "server" ? readThreadShell(target.threadRef) : null;
    const activeDraftThread = target
      ? target.kind === "server"
        ? drafts.getDraftThread(target.threadRef)
        : drafts.getDraftSession(target.draftId)
      : null;
    return {
      activeDraftThread,
      activeThread: activeThread ?? undefined,
      defaultProjectRef: resolveDefaultProjectRef(
        readProjects(),
        useUiStateStore.getState().projectOrder,
        lastUsedProjectKey,
        appAtomRegistry.get(defaultProjectFallbackReadyAtom(lastUsedProjectKey)),
        selectProjectGroupingSettings(getClientSettings()),
      ),
      handleNewThread: (ref: ScopedProjectRef) => handleNewThread(readNewThreadProjectRef(ref)),
    };
  };
  // Grouped like the sidebar, so the shortcut and the New thread button agree.
  const readProjectGroups = (excludedEnvironmentIds: ReadonlySet<EnvironmentId>) =>
    buildSidebarProjectSnapshots(
      {
        projects: readProjects(),
        excludedEnvironmentIds,
        groupScratchProjects: true,
        settings: selectProjectGroupingSettings(getClientSettings()),
        primaryEnvironmentId: appAtomRegistry.get(primaryEnvironmentIdAtom),
        resolveEnvironmentLabel: () => null,
      },
      m,
    );
  const canOperatePreview = (environmentId: EnvironmentId) =>
    readEnvironmentScope(environmentId, AuthPreviewOperateScope);

  const claim = (event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const startNewLocal: CommandHandler = (event) => {
    claim(event);
    // With no current or open project, such as when every project is archived, pick one.
    void startNewThreadFromContext(readThreadContext()).then((started) => {
      if (!started) openCommandPalette({ open: "new-thread-in" });
    });
  };

  // F23: browser commands act only on a focused browser surface, Find on a panel that answers it,
  // and tab lifecycle on a focused native guest. Unclaimed keys reach the app or the browser.
  const previewCommand =
    (command: KeybindingCommand): CommandHandler =>
    (event) => {
      const action = previewActionForFocusedCommand(command, true);
      if (!action) return false;
      claim(event);
      const environmentId = readRouteEnvironmentId();
      if (environmentId && canOperatePreview(environmentId)) dispatchPreviewAction(action);
    };
  const isChatRouteActive = () =>
    router.state.matches.some((match) => match.routeId === CHAT_ROUTE_ID) &&
    !router.state.matches.some((match) => isAppModalPage(match.pathname)) &&
    !isCommandPaletteOpen();

  // Guest browser chords arrive as typed actions, already prevented inside the guest (F23).
  const stopDesktopPreviewActions =
    globalThis.window?.desktopBridge?.onPreviewBrowserAction?.((event) => {
      if (!isChatRouteActive()) return;
      // Read router state inside the native callback, including before the next React render.
      const threadRef = readRouteThreadRef();
      if (!threadRef || !canOperatePreview(threadRef.environmentId)) return;
      const action = previewDesktopActionForCurrentHost(event, threadRef);
      if (action) dispatchPreviewAction(action);
    }) ?? (() => {});

  const browserCommands: CommandHandlers = {
    "preview.new": previewCommand("preview.new"),
    "preview.close": previewCommand("preview.close"),
    "preview.reopenClosed": previewCommand("preview.reopenClosed"),
    "preview.refresh": previewCommand("preview.refresh"),
    "preview.focusUrl": previewCommand("preview.focusUrl"),
    "preview.zoomIn": previewCommand("preview.zoomIn"),
    "preview.zoomOut": previewCommand("preview.zoomOut"),
    "preview.resetZoom": previewCommand("preview.resetZoom"),
    "preview.find": previewCommand("preview.find"),
  };

  const stopCommands = registerCommands(
    {
      ...browserCommands,
      "chat.newLocal": startNewLocal,
      "chat.newWithoutProject": (event) => {
        const { activeThread, activeDraftThread } = readThreadContext();
        const environmentId = scratch.scratchEnvironmentId(
          activeThread?.environmentId ?? activeDraftThread?.environmentId ?? null,
        );
        if (environmentId === null) return;
        claim(event);
        void scratch.startScratchThread(environmentId);
      },
      "chat.new": (event) => {
        const { sidebarExcludedEnvironmentIds, sidebarProjectScopeKeys } =
          useUiStateStore.getState();
        const excludedEnvironmentIds = new Set(sidebarExcludedEnvironmentIds);
        const groups = readProjectGroups(excludedEnvironmentIds);
        const settings = getClientSettings();
        const scopeKeys = resolveSidebarProjectScopeKeys({
          groups,
          keys: sidebarProjectScopeKeys,
          settings: selectProjectGroupingSettings(settings),
        });
        const { activeThread, activeDraftThread } = readThreadContext();
        const visibleGroups = pickableProjectGroups(groups);
        const hasEnvironmentFilter = excludedEnvironmentIds.size > 0;
        const scopedProjectRef = resolveScopedNewThreadProjectRef({
          shiftKey: false,
          scopedProjectGroups:
            hasEnvironmentFilter && visibleGroups.length === 1
              ? visibleGroups
              : settings.boringSidebarEnabled
                ? []
                : visibleGroups.filter((group) => scopeKeys.includes(group.projectKey)),
          viewed: activeThread ?? activeDraftThread,
        });
        if (scopedProjectRef) {
          claim(event);
          void handleNewThread(readNewThreadProjectRef(scopedProjectRef));
          return;
        }
        if (
          !shouldCreateNewThreadInCurrentProject(
            hasEnvironmentFilter,
            visibleGroups.length,
            groups.length,
          )
        ) {
          claim(event);
          openCommandPalette({ open: "new-thread-in" });
          return;
        }
        startNewLocal(event);
      },
      "preview.toggle": (event) => {
        claim(event);
        const threadRef = readRouteThreadRef();
        if (!threadRef || (!canOperatePreview(threadRef.environmentId) && !readPreviewOpen())) {
          return;
        }
        if (!isPreviewAvailableFor(threadRef.environmentId)) {
          toastManager.add(
            stackedThreadToast({
              type: "info",
              title: m(msg("Preview is desktop-only")),
              description: m(msg("Open T3 Code in the desktop app to use the in-app preview.")),
            }),
          );
          return;
        }
        dispatchPreviewAction("toggle-panel");
      },
    },
    {
      when: isChatRouteActive,
      available: (command) => {
        if (!(command in browserCommands)) return true;
        if (isNativePreviewTabCommand(command)) {
          return readFocusedPreviewHost(readRouteThreadRef()) !== null;
        }
        if (command !== "preview.find") return isBrowserSurfaceFocused();
        if (!isPanelFindAvailable()) return false;
        const environmentId = readRouteEnvironmentId();
        return environmentId !== null && canOperatePreview(environmentId);
      },
      context: () => {
        const threadRef = readRouteThreadRef();
        return {
          nativePreviewFocus: readFocusedPreviewHost(threadRef) !== null,
          terminalOpen: threadRef
            ? selectThreadTerminalUiState(
                useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
                threadRef,
              ).terminalOpen
            : false,
          rightPanelOpen: isRightPanelOpen(
            threadRef ?? readPagePanelRef(router.state.location.pathname),
          ),
          previewOpen: readPreviewOpen(),
          draftThreadRoute: readRouteTarget()?.kind === "draft",
        };
      },
      onKeyDown: (event) => {
        if (event.key !== "Escape") return false;
        const selection = useThreadSelectionStore.getState();
        if (selection.selectedThreadKeys.size === 0) return false;
        event.preventDefault();
        selection.clearSelection();
      },
    },
  );
  return () => {
    stopCommands();
    stopDesktopPreviewActions();
  };
}
