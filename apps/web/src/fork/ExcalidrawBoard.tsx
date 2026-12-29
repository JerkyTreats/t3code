import {
  CaptureUpdateAction,
  convertToExcalidrawElements,
  Excalidraw,
  exportToBlob,
  getCommonBounds,
  MainMenu,
  newElementWith,
  restoreElements,
  viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import { msg, T, useMessages } from "gt-react";

import "@excalidraw/excalidraw/index.css";
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadCanvasScene } from "@t3tools/contracts/threadCanvas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { canvasSurfaceCardOf } from "@t3tools/shared/canvasSurfaceCard";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal, flushSync } from "react-dom";

import ChatMarkdown from "../components/ChatMarkdown";
import { spliceMarkdownBlock, type MarkdownBlock } from "../components/chat/markdownBlockEdit";
import { HtmlRenderFrame } from "../components/chat/HtmlRenderFrame";
import { observeResize } from "../lib/observeResize";
import { useStableCallback } from "../hooks/useStableCallback";
import { useTheme } from "../hooks/useTheme";
import { presentBrowserSurfaceSlots } from "../browser/BrowserSurfaceSlot";
import { isElectron } from "../env";
import { announceRasterScaleChange } from "../lib/rasterScale";
import {
  type AssistantCitationSourceAnchor,
  createAssistantTextSelector,
} from "../lib/assistantTextSelection";
import { readLocalApi } from "../localApi";
import { readThreadShell } from "../state/entities";
import {
  ThreadCanvasSync,
  type SaveThreadCanvas,
  type ThreadCanvasTarget,
} from "./ThreadCanvasSync";
import {
  coveredText,
  renderedCardsIn,
  drawingTurnOf,
  isUserMark,
  toSavableElements,
  unseenSketchMarks,
  unseenMarks,
} from "./canvasMarks";
import {
  CARD_ANCHOR_KEY,
  cardAnchorOf,
  isStaleDrawingCopy,
  TURN_ANCHOR_KEY,
  type TurnAnchor,
  turnAnchorOf,
} from "@t3tools/shared/threadCanvasDrawing";
import { type CanvasMarksSeen, canvasMarkStamps } from "@t3tools/shared/threadCanvasMarks";
import {
  type CanvasCard,
  canvasCardsOf,
  fittedCardHeights,
  onCanvasReveal,
  sameCanvasCards,
  wheelPansBoard,
} from "./canvasCards";
import {
  canvasCitationText,
  type CanvasRightClick,
  insertCiteMenuItem,
  isCanvasContextMenu,
  isElementContextMenu,
  isHandedToExcalidraw,
  openExcalidrawCanvasMenu,
} from "./canvasContextMenus";
import { CANVAS_CARD_MARKDOWN_EXTENSIONS } from "./canvasStateChips";
import { CanvasPlacement } from "./CanvasPlacement";
import { CanvasSurfaceCardView, placeSurfaceCard } from "./CanvasSurfaceCardView";
import {
  canvasTerminalIdsOf,
  cardsShowingElsewhere,
  createSurfaceActivation,
  publishCanvasTerminals,
  registerCanvasBoard,
  type RenderPanelSurface,
} from "./canvasSurfaceCards";
import { forwardCardMiddleDrag } from "./cardMiddleDrag";
import { followCards } from "./canvasCardFollow";
import {
  AGENT_PRESENCE_MS,
  agentStrokesOf,
  chatColorOf,
  playAgentPresence,
} from "./canvasChatPresence";
import { BoardActivityStrip } from "./CanvasChatStatus";
import {
  extractCanvasAnchors,
  nextDefaultName,
  useCanvasAnchorsStore,
  useFocusedChat,
  type WorkspaceBoardActions,
} from "./canvasAnchors";
import { boardStorageKey, isDeletedBoard } from "./workspaceCanvasBoards";
import { reportDraftScene, takeDraftMarks, withoutTakenMarks } from "./draftBoardHandoff";
import { type SketchBox, sketchAreas, sketchFrame } from "./sketchAreas";
import {
  layoutTurns,
  resetTurnLayout,
  THREAD_START_TURN_ID,
  TURN_INSET_PX,
  type BoardBox,
  type TurnBoard,
} from "./turnBoard";
import { tableWidthOf } from "./turnTableWidth";

type ExcalidrawProps = React.ComponentProps<typeof Excalidraw>;
type BoardChange = NonNullable<ExcalidrawProps["onChange"]>;
type BoardElements = Parameters<BoardChange>[0];
type BoardElement = BoardElements[number];
type BoardView = Pick<Parameters<BoardChange>[1], "scrollX" | "scrollY" | "zoom">;
type BoardPiece = "hero" | "composer";
type BoardRect = { x: number; y: number; width: number; height: number };

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string;
  }
}

const DRAFT_STORAGE_KEY = "t3code:demo:draft-excalidraw-board";
const BOARD_SAVE_DELAY_MS = 400;
const BOARD_PIECES: readonly BoardPiece[] = ["hero", "composer"];
// T3's pieces sit inside their box, so its stroke and handles stay grabbable.
const FRAME_INSET_PX = 12;
const FRAME_STROKE_COLOR = "#868e96";
const HERO_DEFAULT_HEIGHT_PX = 130;
const COMPOSER_DEFAULT_HEIGHT_PX = 122;
const COMPOSER_DEFAULT_WIDTH_PX = 760;
const TOPBAR_FALLBACK_PX = 48;
// A landing turn stops under Excalidraw's toolbar and above the composer.
const TOOLBAR_CLEARANCE_PX = 64;
const COMPOSER_CLEARANCE_PX = 24;
const TURN_STROKE_OPACITY = 40;
const PAN_DURATION_MS = 280;
// How long the zoom must rest before surface cards lay out again at it.
const RASTER_SETTLE_MS = 200;
// How far the camera may sit from the latest turn and still count as following it.
const FOLLOW_TOLERANCE_PX = 48;
const SKETCH_MAX_EDGE_PX = 1600;
// A small area is drawn larger so its words stay legible, up to this much.
const SKETCH_MAX_UPSCALE = 2;
// Base64 costs a third more, and a larger picture would be refused by the save.
const SKETCH_MAX_BYTES = 5_000_000;

// The app serves the board's fonts here (vite/excalidrawFonts.ts). Excalidraw still lists
// esm.sh after this path, but only asks it for a font the app failed to serve.
window.EXCALIDRAW_ASSET_PATH = "/excalidraw/";

function readSavedBoard(storageKey: string): ExcalidrawInitialDataState {
  const appState = { viewBackgroundColor: "transparent" };
  try {
    const saved = localStorage.getItem(storageKey);
    const elements: BoardElement[] = saved === null ? [] : JSON.parse(saved);
    // The first demo kept one chat box per board; turns have their own boxes now.
    return { elements: elements.filter((el) => el.customData?.t3Piece !== "chat"), appState };
  } catch {
    return { elements: [], appState };
  }
}

function framePiece(element: BoardElement): BoardPiece | null {
  const piece = element.customData?.t3Piece;
  return BOARD_PIECES.find((candidate) => candidate === piece) ?? null;
}

/** Default boxes in view pixels, stacked around the column's center like the regular draft hero. */
function defaultViewRect(piece: BoardPiece, root: HTMLElement): BoardRect {
  const { width: columnWidth, height: columnHeight } = root.getBoundingClientRect();
  const centered = (width: number) => (columnWidth - width) / 2;
  const width = Math.min(COMPOSER_DEFAULT_WIDTH_PX, columnWidth - 2 * FRAME_INSET_PX);
  const composerTop = columnHeight / 2 - COMPOSER_DEFAULT_HEIGHT_PX / 2;
  return piece === "composer"
    ? { x: centered(width), y: composerTop, width, height: COMPOSER_DEFAULT_HEIGHT_PX }
    : {
        x: centered(width),
        y: composerTop - HERO_DEFAULT_HEIGHT_PX,
        width,
        height: HERO_DEFAULT_HEIGHT_PX,
      };
}

function createFrame(piece: BoardPiece, root: HTMLElement, view: BoardView) {
  const rect = defaultViewRect(piece, root);
  const zoom = view.zoom.value;
  const [frame] = convertToExcalidrawElements([
    {
      type: "rectangle",
      x: rect.x / zoom - view.scrollX,
      y: rect.y / zoom - view.scrollY,
      width: rect.width / zoom,
      height: rect.height / zoom,
      strokeColor: FRAME_STROKE_COLOR,
      roundness: { type: 3 },
      customData: { t3Piece: piece },
    },
  ]);
  return frame;
}

function composerStack(root: HTMLElement) {
  return root.querySelector<HTMLElement>('[data-board-piece="composer"]');
}

/** Replaces any missing box and fits the composer's. */
function reconcileFrames(elements: BoardElements, root: HTMLElement, view: BoardView) {
  const composer = composerStack(root);
  const composerHeight = composer
    ? (composer.getBoundingClientRect().height + 2 * FRAME_INSET_PX) / view.zoom.value
    : null;
  const present = new Set(elements.filter((element) => !element.isDeleted).map(framePiece));
  const created = BOARD_PIECES.filter((piece) => !present.has(piece)).flatMap((piece) => {
    const frame = createFrame(piece, root, view);
    return frame === undefined ? [] : [frame];
  });
  let changed = created.length > 0;
  const reconciled = [...elements, ...created].map((element) => {
    const piece = framePiece(element);
    if (piece === null || element.isDeleted) return element;
    const height =
      piece === "composer" &&
      composerHeight !== null &&
      Math.abs(element.height - composerHeight) >= 1
        ? composerHeight
        : element.height;
    if (element.angle === 0 && element.height === height) return element;
    changed = true;
    return newElementWith(element, { angle: 0 as typeof element.angle, height });
  });
  return changed ? reconciled : null;
}

/** Publishes each box's view rect as column variables, so moving a box skips React. */
function publishFrames(elements: BoardElements, root: HTMLElement, view: BoardView) {
  const zoom = view.zoom.value;
  for (const element of elements) {
    const piece = framePiece(element);
    if (piece === null || element.isDeleted) continue;
    const rect = {
      left: (element.x + view.scrollX) * zoom + FRAME_INSET_PX,
      top: (element.y + view.scrollY) * zoom + FRAME_INSET_PX,
      width: element.width * zoom - 2 * FRAME_INSET_PX,
      height: element.height * zoom - 2 * FRAME_INSET_PX,
    };
    for (const [edge, value] of Object.entries(rect)) {
      root.style.setProperty(`--board-${piece}-${edge}`, `${value}px`);
    }
  }
  root.dataset.boardFrames = "true";
}

function boardRootOf(board: HTMLElement | null) {
  return board?.closest<HTMLElement>("[data-board-root]") ?? null;
}

// Boxes are bookkeeping, so they stay out of undo history.
function syncFrames(
  api: ExcalidrawImperativeAPI,
  root: HTMLElement,
  elements: BoardElements,
  view: BoardView,
) {
  const reconciled = reconcileFrames(elements, root, view);
  if (reconciled !== null) {
    api.updateScene({ elements: reconciled, captureUpdate: CaptureUpdateAction.NEVER });
  }
  publishFrames(reconciled ?? elements, root, view);
}

/**
 * The drawing an element moves with: its own, the one whose card a mark was carried on, or the
 * one a user's box holds.
 */
function drawingGroupOf(customData: Record<string, unknown> | undefined) {
  for (const key of ["t3Drawing", "t3Follow", "t3Holds"]) {
    const record = customData?.[key];
    const id =
      typeof record === "object" && record !== null
        ? Reflect.get(record, key === "t3Drawing" ? "id" : "drawing")
        : undefined;
    if (typeof id === "string" && id !== "") return id;
  }
  return null;
}

function holdsOf(customData: Record<string, unknown> | undefined) {
  const record = customData?.t3Holds;
  const drawing =
    typeof record === "object" && record !== null ? Reflect.get(record, "drawing") : undefined;
  return typeof drawing === "string" ? drawing : null;
}

function asBoardBox(element: BoardElement): BoardBox {
  const { t3Turn, t3TurnWidth, t3Card } = element.customData ?? {};
  return {
    key: element.id,
    group: drawingGroupOf(element.customData),
    anchor: turnAnchorOf(element),
    onCard: cardAnchorOf(element) !== null,
    card: t3Card !== undefined,
    // The box's title carries the same stamp, but only the box grows.
    holds: element.type === "text" ? null : holdsOf(element.customData),
    container: element.type === "text" ? element.containerId : null,
    turnId: typeof t3Turn === "string" ? t3Turn : null,
    requestedWidth: typeof t3TurnWidth === "number" ? t3TurnWidth : null,
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height,
  };
}

function readBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function boxOf(elements: ReadonlyArray<BoardElement>): SketchBox {
  const [minX, minY, maxX, maxY] = getCommonBounds(elements);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** The reader's marks and their labels, which sketches draw. T3's own elements stay out. */
function sketchableOf(elements: BoardElements) {
  const users = new Set(elements.filter(isUserMark).map((element) => element.id));
  return elements.filter(
    (element) =>
      users.has(element.id) ||
      (element.type === "text" && !element.isDeleted && users.has(element.containerId ?? "")),
  );
}

/** Renders one area's picture: what `sketchFrame` chose, cropped to its box. */
function renderSketch(
  api: ExcalidrawImperativeAPI,
  crop: SketchBox,
  drawn: ReadonlyArray<BoardElement>,
) {
  // Excalidraw sizes an export to its frame and draws what overlaps it, which crops to the area.
  // The skeleton's frame takes its children's bounds, so the crop is set after.
  const [skeleton] = convertToExcalidrawElements([{ type: "frame", children: [] }]);
  return exportToBlob({
    // A frame export drops elements of any other frame, so marks in the reader's frames leave them.
    elements: drawn.map((element) =>
      element.frameId === null ? element : newElementWith(element, { frameId: null }),
    ),
    exportingFrame: skeleton?.type === "frame" ? newElementWith(skeleton, crop) : null,
    files: api.getFiles(),
    mimeType: "image/png",
    appState: { exportBackground: true, viewBackgroundColor: "#ffffff" },
    getDimensions: (width: number, height: number) => {
      const scale = Math.min(SKETCH_MAX_UPSCALE, SKETCH_MAX_EDGE_PX / Math.max(width, height));
      return { width: width * scale, height: height * scale, scale };
    },
  });
}

const turnElementId = (turnId: string | null) => `turn-box:${turnId}`;

function turnData(box: BoardBox, title: string) {
  return { t3Turn: box.turnId, t3TurnWidth: box.requestedWidth, t3TurnTitle: title };
}

// Ids follow the turn, so a second client lands the same box instead of a duplicate.
function createTurnBox(box: BoardBox, title: string) {
  const [element] = convertToExcalidrawElements(
    [
      {
        type: "rectangle",
        id: turnElementId(box.turnId),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        strokeColor: FRAME_STROKE_COLOR,
        strokeWidth: 1,
        opacity: TURN_STROKE_OPACITY,
        roundness: { type: 3 },
        customData: turnData(box, title),
      },
    ],
    { regenerateIds: false },
  );
  return element;
}

/** Each turn's height, and the width it asks for: an html render's, or a wide table's. */
function measureCards(turnBoard: TurnBoard) {
  return turnBoard.cards().map(({ id, element, requestedWidth }) => {
    const tableWidth = tableWidthOf(element);
    return {
      id,
      height: element.offsetHeight,
      requestedWidth:
        tableWidth === null ? requestedWidth : Math.max(requestedWidth ?? 0, tableWidth),
    };
  });
}

const CARD_SHRINK_SLACK_PX = 32;

const sameAnchor = (left: TurnAnchor | null, right: TurnAnchor | null) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.turn === right.turn &&
    left.edge === right.edge &&
    left.at === right.at &&
    left.dy === right.dy &&
    left.x === right.x);

function withAnchor(customData: BoardElement["customData"], anchor: TurnAnchor | null) {
  const { [TURN_ANCHOR_KEY]: _previous, ...rest } = customData ?? {};
  return anchor === null ? rest : { ...rest, [TURN_ANCHOR_KEY]: anchor };
}

/**
 * Applies the turn layout to the scene, restoring any turn box that was deleted. Markdown cards
 * take the height of their text first, so the layout makes room for what they really show.
 */
function reconcileTurns(api: ExcalidrawImperativeAPI, turnBoard: TurnBoard) {
  const rawMeasured = measureCards(turnBoard);
  // A hidden or unlaid-out board measures 0 px across all turns; reconciling would collapse saved boxes to 24 px.
  if (rawMeasured.length > 0 && rawMeasured.every((turn) => turn.height === 0)) return;
  const all = api.getSceneElementsIncludingDeleted();
  // Deduplicate any stale/copied boxes claiming the same turnId so layoutTurns and placeCards
  // never split-brain onto different elements or leave double overlapping borders.
  const canonicalElementIdByTurnId = new Map<string, string>();
  for (const element of all) {
    const { turnId } = asBoardBox(element);
    if (turnId === null) continue;
    const existingId = canonicalElementIdByTurnId.get(turnId);
    if (existingId === undefined) {
      canonicalElementIdByTurnId.set(turnId, element.id);
      continue;
    }
    const preferredId = turnElementId(turnId);
    if (element.id === preferredId && existingId !== preferredId) {
      canonicalElementIdByTurnId.set(turnId, element.id);
    } else if (existingId !== preferredId) {
      const existingElement = all.find((candidate) => candidate.id === existingId);
      if (existingElement?.isDeleted && !element.isDeleted) {
        canonicalElementIdByTurnId.set(turnId, element.id);
      }
    }
  }
  const existingHeightByTurnId = new Map<string, number>();
  for (const element of all) {
    const { turnId } = asBoardBox(element);
    if (turnId !== null && canonicalElementIdByTurnId.get(turnId) === element.id) {
      existingHeightByTurnId.set(turnId, element.height);
    }
  }
  const measured = rawMeasured.flatMap((turn) => {
    if (turn.height > 0) return [turn];
    const existingHeight = existingHeightByTurnId.get(turn.id);
    if (existingHeight === undefined) return [];
    return [{ ...turn, height: Math.max(1, existingHeight - 2 * TURN_INSET_PX) }];
  });
  if (rawMeasured.length > 0 && measured.length === 0) return;
  const activeTurnIds = new Set(measured.map((turn) => turn.id));
  const hasPrefixTurn = activeTurnIds.has(THREAD_START_TURN_ID);
  const live = all.filter((element) => {
    const { turnId } = asBoardBox(element);
    if (turnId !== null && canonicalElementIdByTurnId.get(turnId) !== element.id) return false;
    if (turnId === THREAD_START_TURN_ID && !hasPrefixTurn) return false;
    return !element.isDeleted || (turnId !== null && activeTurnIds.has(turnId));
  });
  const fitted = fittedCardHeights(turnBoard.layer(), TURN_INSET_PX);
  const boxes = live.map((element) => {
    const box = asBoardBox(element);
    const height = element.isDeleted ? undefined : fitted.get(element.id);
    if (height === undefined) return box;
    // A small shrink is left alone, so no measurement that wavers can set off a loop of saves.
    const grows = height - box.height >= 1;
    const shrinks = box.height - height >= CARD_SHRINK_SLACK_PX;
    return grows || shrinks ? { ...box, height, grew: grows } : box;
  });
  const titles = new Map(turnBoard.cards().map((card) => [card.id, card.title]));
  const placed = layoutTurns(boxes, measured);
  const byKey = new Map(placed.map((box) => [box.key, box]));
  let changed = false;
  const elements = all.map((element) => {
    const { turnId: existingTurnId } = asBoardBox(element);
    const isDuplicateTurnBox =
      existingTurnId !== null && canonicalElementIdByTurnId.get(existingTurnId) !== element.id;
    if (isDuplicateTurnBox || (existingTurnId === THREAD_START_TURN_ID && !hasPrefixTurn)) {
      if (element.isDeleted) return element;
      changed = true;
      return newElementWith(element, { isDeleted: true });
    }
    const box = byKey.get(element.id);
    if (box === undefined) return element;
    const restored = element.isDeleted && box.turnId !== null;
    const title = box.turnId === null ? undefined : titles.get(box.turnId);
    const existingTitle =
      typeof element.customData?.t3TurnTitle === "string" ? element.customData.t3TurnTitle : "";
    const anchor = box.anchor ?? null;
    const anchorMoved = box.turnId === null && !sameAnchor(turnAnchorOf(element), anchor);
    if (
      !restored &&
      !anchorMoved &&
      (title === undefined || element.customData?.t3TurnTitle === title) &&
      box.x === element.x &&
      box.y === element.y &&
      box.width === element.width &&
      box.height === element.height
    ) {
      return element;
    }
    changed = true;
    return newElementWith(element, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      isDeleted: false,
      ...(box.turnId !== null
        ? { customData: turnData(box, title ?? existingTitle) }
        : anchorMoved
          ? { customData: withAnchor(element.customData, anchor) }
          : {}),
    });
  });
  const known = new Set(all.map((element) => element.id));
  const created = placed.flatMap((box) => {
    if (known.has(box.key)) return [];
    const element = createTurnBox(box, titles.get(box.turnId ?? "") ?? "");
    return element === undefined ? [] : [element];
  });
  if (changed || created.length > 0) {
    api.updateScene({
      elements: [...elements, ...created],
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }
}

const turnBoxes = new WeakMap<object, ReadonlyMap<string, BoardElement>>();

/** Each turn's box by turn id, worked out once per scene, since panning asks for it every frame. */
function turnBoxesOf(elements: ReadonlyArray<BoardElement>) {
  const known = turnBoxes.get(elements);
  if (known !== undefined) return known;
  const boxes = new Map(
    elements.flatMap((element) => {
      const { turnId } = asBoardBox(element);
      return turnId === null ? [] : [[turnId, element] as const];
    }),
  );
  turnBoxes.set(elements, boxes);
  return boxes;
}

/**
 * Moves each piece a chat drew from its card with that card, and keeps the offset of a piece the
 * user moved. While a drag is under way only pieces following a moved card change, so the piece
 * being dragged is left to Excalidraw; returns whether an offset still waits for the drag to end.
 */
function followCardMoves(
  api: ExcalidrawImperativeAPI,
  elements: BoardElements,
  lastCards: { current: ReadonlyMap<string, { x: number; y: number }> },
  dragging: boolean,
) {
  const followed = followCards(elements, lastCards.current);
  if (followed === null) return false;
  lastCards.current = followed.cards;
  let deferred = false;
  let changed = false;
  const next = api.getSceneElementsIncludingDeleted().map((element) => {
    const change = followed.changes.get(element.id);
    if (change === undefined) return element;
    if (change.kind === "anchor" && dragging) {
      deferred = true;
      return element;
    }
    changed = true;
    return change.kind === "move"
      ? newElementWith(element, { x: change.x, y: change.y })
      : newElementWith(element, {
          customData: { ...element.customData, [CARD_ANCHOR_KEY]: change.anchor },
        });
  });
  if (changed) api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER });
  return deferred;
}

/** The chat card on the board that shows a thread, if any. */
function chatCardOf(elements: ReadonlyArray<BoardElement>, threadId: string) {
  for (const element of elements) {
    const card = canvasSurfaceCardOf(element.customData?.t3Card);
    if (card?.surface.kind === "side-chat" && card.surface.threadId === threadId) {
      return { element, title: card.title };
    }
  }
  return null;
}

/** A chat card's accent colour, or none for any other card. */
function chatAccentOf(card: CanvasCard): CSSProperties | undefined {
  return card.card.kind === "surface" && card.card.surface.kind === "side-chat"
    ? ({ "--canvas-chat-color": chatColorOf(card.card.surface.threadId) } as CSSProperties)
    : undefined;
}

// Where an agent's cursor starts: inside the corner of its chat card or of the latest turn.
const PRESENCE_START_INSET_PX = 40;

/** Moves the card layer with the camera, and each card to its box, without touching React. */
function placeCards(
  api: ExcalidrawImperativeAPI,
  turnBoard: TurnBoard,
  board: HTMLElement,
  view: BoardView,
  surfaces: ReturnType<typeof createSurfaceActivation>,
) {
  const layer = turnBoard.layer();
  const origin = layer?.parentElement;
  if (!layer || !origin) return;
  const boardRect = board.getBoundingClientRect();
  const originRect = origin.getBoundingClientRect();
  const zoom = view.zoom.value;
  const left = view.scrollX * zoom + boardRect.left - originRect.left;
  const top = view.scrollY * zoom + boardRect.top - originRect.top;
  layer.style.transform = `translate(${left}px, ${top}px) scale(${zoom})`;
  const scene = api.getSceneElements();
  const boxes = turnBoxesOf(scene);
  for (const card of turnBoard.cards()) {
    const box = boxes.get(card.id);
    if (box === undefined) continue;
    card.element.style.transform = `translate(${box.x + TURN_INSET_PX}px, ${box.y + TURN_INSET_PX}px)`;
    card.element.style.width = `${box.width - 2 * TURN_INSET_PX}px`;
    card.element.dataset.placed = "true";
  }
  placeOverElements(layer, scene);
  surfaces.update(scene, view, boardRect);
  // A desktop browser is a native view over its slot, which re-presents only on resize or scroll,
  // so a live browser card asks its slot directly after the card has moved, waking nothing else.
  if (isElectron && surfaces.showsLive("preview")) requestSlotPresent();
}

const sceneById = new WeakMap<object, ReadonlyMap<string, BoardElement>>();

/** On a spineless workspace canvas, markdown cards still fit their height to their text. */
function fitMarkdownCards(api: ExcalidrawImperativeAPI, layer: HTMLElement | null) {
  if (!layer) return;
  const fitted = fittedCardHeights(layer, TURN_INSET_PX);
  if (fitted.size === 0) return;
  const all = api.getSceneElementsIncludingDeleted();
  let changed = false;
  const next = all.map((element) => {
    if (element.isDeleted) return element;
    const height = fitted.get(element.id);
    if (height === undefined) return element;
    const grows = height - element.height >= 1;
    const shrinks = element.height - height >= CARD_SHRINK_SLACK_PX;
    if (!grows && !shrinks) return element;
    changed = true;
    return newElementWith(element, { height });
  });
  if (changed) {
    api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER });
  }
}

/**
 * Keeps each card in its element's box, inset like a turn, and each citation anchor over its
 * element, hiding the anchor once the element is gone. React renders a card but never places it,
 * so dragging or resizing one re-renders nothing.
 */
function placeOverElements(layer: HTMLElement, elements: ReadonlyArray<BoardElement>) {
  let byId = sceneById.get(elements);
  if (byId === undefined) {
    byId = new Map(elements.map((element) => [element.id, element]));
    sceneById.set(elements, byId);
  }
  for (const child of layer.children) {
    if (!(child instanceof HTMLElement)) continue;
    const { canvasCiteAnchor: anchorId, canvasCardId: cardId } = child.dataset;
    const id = anchorId ?? cardId;
    if (id === undefined) continue;
    const element = byId.get(id);
    if (anchorId !== undefined) child.hidden = element === undefined;
    if (element === undefined) continue;
    const inset = cardId === undefined ? 0 : TURN_INSET_PX;
    const width = `${element.width - 2 * inset}px`;
    const height = `${element.height - 2 * inset}px`;
    child.style.transform = `translate(${element.x + inset}px, ${element.y + inset}px)`;
    child.style.width = width;
    child.style.height = height;
    // A panel lays out in its raster box, which the card's size sets.
    const raster = child.firstElementChild;
    if (raster instanceof HTMLElement && raster.classList.contains("canvas-card-raster")) {
      raster.style.width = width;
      raster.style.height = height;
    }
  }
}

let slotPresentFrame: number | null = null;
function requestSlotPresent() {
  if (slotPresentFrame !== null) return;
  slotPresentFrame = requestAnimationFrame(() => {
    slotPresentFrame = null;
    presentBrowserSurfaceSlots();
  });
}

/** The camera that shows the latest turn: its top under the toolbar, or its end if it overflows. */
function latestTurnCamera(
  api: ExcalidrawImperativeAPI,
  turnBoard: TurnBoard,
  root: HTMLElement,
  view: BoardView,
) {
  const latest = turnBoard.cards().at(-1);
  const box = api
    .getSceneElements()
    .find((element) => latest !== undefined && asBoardBox(element).turnId === latest.id);
  if (box === undefined) return null;
  const rootRect = root.getBoundingClientRect();
  const headerHeight =
    root.querySelector("[data-chat-header]")?.getBoundingClientRect().height ?? TOPBAR_FALLBACK_PX;
  const composerTop =
    root.querySelector('[data-chat-composer-stack="true"]')?.getBoundingClientRect().top ??
    rootRect.bottom;
  const zoom = view.zoom.value;
  const visibleTop = (headerHeight + TOOLBAR_CLEARANCE_PX) / zoom;
  const visibleBottom = (composerTop - rootRect.top - COMPOSER_CLEARANCE_PX) / zoom;
  // A drawing the turn landed under counts as part of the turn, so the camera keeps it in view.
  const bottom = Math.max(
    box.y + box.height,
    ...api
      .getSceneElements()
      .filter((element) => latest !== undefined && drawingTurnOf(element) === latest.id)
      .map((element) => element.y + element.height),
  );
  const fits = bottom - box.y <= visibleBottom - visibleTop;
  return {
    scrollX: rootRect.width / 2 / zoom - (box.x + box.width / 2),
    scrollY: fits ? visibleTop - box.y : visibleBottom - bottom,
  };
}

/**
 * Fills the chat column with a local Excalidraw board. A draft's boxes position the composer and
 * hero. A thread's boxes are its turns, which land down the board while the camera pans to follow.
 */
export default function ExcalidrawBoard({
  draft,
  storageId,
  turnBoard,
  canvasThread,
  workspaceMode = false,
  onBoardActions,
  renderPanelSurface,
  newSurfaces = [],
  onCite,
}: {
  draft: boolean;
  storageId: string;
  turnBoard: TurnBoard;
  /** The server thread whose canvas this board shows, once the thread exists there. */
  canvasThread: ThreadCanvasTarget | null;
  /**
   * Spineless workspace canvas: no vertical turn spine or turn-chasing camera. Its chats, frames
   * and focused chat pin live in the canvas anchors store, which the sidebar also reads.
   */
  workspaceMode?: boolean | undefined;
  /** Exposes camera jump, zoom-to-fit, and frame creation controls to workspace chrome. */
  onBoardActions?: ((actions: WorkspaceBoardActions | null) => void) | undefined;
  /** Renders a right panel surface in a card, as the panel renders it. */
  renderPanelSurface?: RenderPanelSurface | undefined;
  /** The panel's new tabs, offered by the empty-canvas menu to place at a scene point. */
  newSurfaces?: ReadonlyArray<{
    readonly label: string;
    readonly available: boolean;
    readonly place: (at: { readonly x: number; readonly y: number }) => void;
  }>;
  /** The timeline's Cite, which quotes an element through the composer. */
  onCite?:
    | ((citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean)
    | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const m = useMessages();
  const storageKey = draft ? DRAFT_STORAGE_KEY : boardStorageKey(storageId);
  const anchorsKey =
    workspaceMode && canvasThread !== null
      ? `${canvasThread.environmentId}:${canvasThread.threadId}`
      : null;
  // A thread board has no focused chat pin; "" names no board in the anchors store.
  const focusedChatThreadId = useFocusedChat(anchorsKey ?? "");
  const [initialData] = useState(() => {
    const saved = readSavedBoard(storageKey);
    if (draft || storageId === "none") return saved;
    return { ...saved, elements: [...(saved.elements ?? []), ...takeDraftMarks<BoardElement>()] };
  });
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const saveTimer = useRef<number | null>(null);
  // Every edit raises an element's version, even one made in place, so a pan leaves the sum alone.
  const lastVersions = useRef<number | null>(null);
  const saveCanvas = useRef<SaveThreadCanvas | null>(null);
  const savedVersions = useRef(0);
  // A scene that arrived before Excalidraw finished loading.
  const waitingScene = useRef<ThreadCanvasScene | null>(null);
  const seenByAgent = useRef<CanvasMarksSeen>({});
  const pendingNotes = useRef(0);
  const [cards, setCards] = useState<ReadonlyArray<CanvasCard>>([]);
  const [liveSurfaces, setLiveSurfaces] = useState<ReadonlySet<string>>(() => new Set());
  const [surfaceActivation] = useState(() => createSurfaceActivation(setLiveSurfaces));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the activation's pending settle timer when the board unmounts
  useEffect(() => () => surfaceActivation.dispose(), [surfaceActivation]);
  // The zoom surface cards lay out at once the camera rests above 100%, so they render crisp.
  const [rasterZoom, setRasterZoom] = useState(1);
  const rasterSettle = useRef<{ zoom: number; timer: number | null }>({ zoom: 1, timer: null });
  const settleRasterZoom = useStableCallback((zoom: number) => {
    const settle = rasterSettle.current;
    if (zoom === settle.zoom) return;
    settle.zoom = zoom;
    if (settle.timer !== null) window.clearTimeout(settle.timer);
    settle.timer = window.setTimeout(() => {
      settle.timer = null;
      setRasterZoom(Math.max(1, Math.round(zoom * 100) / 100));
    }, RASTER_SETTLE_MS);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops a pending raster zoom timer when the board unmounts
  useEffect(
    () => () => {
      const { timer } = rasterSettle.current;
      if (timer !== null) window.clearTimeout(timer);
    },
    [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells canvases sized by device pixels, such as terminals, that their on-screen scale changed
  useEffect(() => {
    announceRasterScaleChange();
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new raster zoom has committed to the cards, which is what the canvases must refit to.
    rasterZoom,
  ]);
  // The card the user asked to show a resource that another live card also shows.
  const [preferredCard, setPreferredCard] = useState<string | null>(null);
  // Elements cited from the board, each with a quote the composer's citation anchors to.
  const [citeAnchors, setCiteAnchors] = useState<ReadonlyArray<{ id: string; text: string }>>([]);
  const coveredCache = useRef(new Map<string, string | null>());
  // Where each card that pieces follow was at the last scene edit.
  const followedCards = useRef<ReadonlyMap<string, { x: number; y: number }>>(new Map());
  const followAfterDrag = useRef(false);
  const syncAfterResize = useRef(false);
  // The thread whose first scene this board took in; until then, drawings arrive without a cursor.
  const presence = useRef({ thread: null as string | null, stops: new Set<() => void>() });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removes any agent cursor still playing in the card layer when the board unmounts
  useEffect(() => {
    const { stops } = presence.current;
    return () => {
      for (const stop of stops) stop();
      stops.clear();
    };
  }, []);
  const lastSketch = useRef("");
  const camera = useRef({
    following: true,
    latestTurn: null as string | null,
    // The last position this board set, which tells its own moves from the reader's.
    set: null as { scrollX: number; scrollY: number } | null,
    panFrame: null as number | null,
  });

  const moveCamera = (target: {
    scrollX: number;
    scrollY: number;
    zoom?: { readonly value: number };
  }) => {
    camera.current.set = { scrollX: target.scrollX, scrollY: target.scrollY };
    if (target.zoom === undefined) {
      api?.updateScene({
        appState: { scrollX: target.scrollX, scrollY: target.scrollY },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    } else {
      api?.updateScene({
        appState: {
          scrollX: target.scrollX,
          scrollY: target.scrollY,
          zoom: target.zoom as ReturnType<ExcalidrawImperativeAPI["getAppState"]>["zoom"],
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  };

  const setFollowing = (following: boolean) => {
    if (camera.current.following === following) return;
    camera.current.following = following;
    turnBoard.reportFollowing(following);
  };

  const cancelPan = useStableCallback(() => {
    if (camera.current.panFrame !== null) cancelAnimationFrame(camera.current.panFrame);
    camera.current.panFrame = null;
  });

  const glideCamera = useStableCallback(
    (target: { scrollX: number; scrollY: number; zoom?: number }) => {
      if (!api) return;
      cancelPan();
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduceMotion) {
        moveCamera({
          scrollX: target.scrollX,
          scrollY: target.scrollY,
          ...(target.zoom === undefined ? {} : { zoom: { value: target.zoom } }),
        });
        return;
      }
      const start = api.getAppState();
      const fromX = start.scrollX;
      const fromY = start.scrollY;
      const fromZoom = start.zoom.value;
      const toZoom = target.zoom ?? fromZoom;
      const startedAt = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / PAN_DURATION_MS);
        const eased = 1 - (1 - t) ** 3;
        moveCamera({
          scrollX: fromX + (target.scrollX - fromX) * eased,
          scrollY: fromY + (target.scrollY - fromY) * eased,
          ...(target.zoom === undefined
            ? {}
            : { zoom: { value: fromZoom + (toZoom - fromZoom) * eased } }),
        });
        if (t < 1) {
          camera.current.panFrame = requestAnimationFrame(step);
        } else {
          camera.current.panFrame = null;
        }
      };
      camera.current.panFrame = requestAnimationFrame(step);
    },
  );

  // Eases toward the latest turn, reading its position each frame because it may still be growing.
  const panToLatest = useStableCallback((animated: boolean) => {
    const root = boardRootOf(boardRef.current);
    if (!api || !root) return;
    cancelPan();
    setFollowing(true);
    const start = api.getAppState();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animated || reduceMotion) {
      const target = latestTurnCamera(api, turnBoard, root, start);
      if (target) moveCamera(target);
      return;
    }
    const startedAt = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / PAN_DURATION_MS);
      const eased = 1 - (1 - progress) ** 3;
      const target = latestTurnCamera(api, turnBoard, root, start);
      if (target) {
        moveCamera({
          scrollX: start.scrollX + (target.scrollX - start.scrollX) * eased,
          scrollY: start.scrollY + (target.scrollY - start.scrollY) * eased,
        });
      }
      camera.current.panFrame = progress < 1 ? requestAnimationFrame(step) : null;
    };
    camera.current.panFrame = requestAnimationFrame(step);
  });

  /** Shows a chat: its card with the top under the toolbar, or the latest turn for this thread. */
  const showChat = (threadId: ThreadId) => {
    const root = boardRootOf(boardRef.current);
    if (!api || !root) return;
    if (threadId === canvasThread?.threadId) {
      panToLatest(true);
      return;
    }
    const card = chatCardOf(api.getSceneElements(), threadId)?.element;
    if (card === undefined) return;
    cancelPan();
    setFollowing(false);
    const headerHeight =
      root.querySelector("[data-chat-header]")?.getBoundingClientRect().height ??
      TOPBAR_FALLBACK_PX;
    const zoom = api.getAppState().zoom.value;
    moveCamera({
      scrollX: root.getBoundingClientRect().width / 2 / zoom - (card.x + card.width / 2),
      scrollY: (headerHeight + TOOLBAR_CLEARANCE_PX) / zoom - card.y,
    });
  };

  // A block edited in a markdown card saves into the card's element, which the board syncs. It
  // saves only while the card still holds the text the editor opened on.
  const editCardBlock = (shown: CanvasCard, block: MarkdownBlock) => {
    if (shown.card.kind !== "markdown") return undefined;
    const { text } = shown.card;
    return (next: string) => {
      if (!api) return false;
      const all = api.getSceneElementsIncludingDeleted();
      const element = all.find((candidate) => candidate.id === shown.id);
      const card = element?.customData?.t3Card as Record<string, unknown> | undefined;
      if (!element || element.isDeleted || card?.text !== text) return false;
      const updated = newElementWith(element, {
        customData: {
          ...element.customData,
          t3Card: { ...card, text: spliceMarkdownBlock(text, block.start, block.end, next) },
        },
      });
      api.updateScene({
        elements: all.map((candidate) => (candidate === element ? updated : candidate)),
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      requestAnimationFrame(() => syncTurns());
      return true;
    };
  };

  const syncTurns = useStableCallback(() => {
    const board = boardRef.current;
    const root = boardRootOf(board);
    if (
      !api ||
      !board ||
      !root ||
      api.getAppState().isLoading ||
      board.clientWidth === 0 ||
      board.clientHeight === 0
    ) {
      return;
    }
    if (workspaceMode) {
      fitMarkdownCards(api, turnBoard.layer());
      const view = api.getAppState();
      placeCards(api, turnBoard, board, view, surfaceActivation);
      settleRasterZoom(view.zoom.value);
      return;
    }
    const currentView = api.getAppState();
    if (currentView.resizingElement !== null) {
      syncAfterResize.current = true;
      placeCards(api, turnBoard, board, currentView, surfaceActivation);
      settleRasterZoom(currentView.zoom.value);
      return;
    }
    reconcileTurns(api, turnBoard);
    const view = api.getAppState();
    placeCards(api, turnBoard, board, view, surfaceActivation);
    settleRasterZoom(view.zoom.value);
    const latest = turnBoard.cards().at(-1)?.id ?? null;
    if (latest !== camera.current.latestTurn) {
      const opening = camera.current.latestTurn === null;
      camera.current.latestTurn = latest;
      if (latest !== null) panToLatest(!opening);
    } else if (camera.current.following && camera.current.panFrame === null) {
      const target = latestTurnCamera(api, turnBoard, root, view);
      if (target && (target.scrollX !== view.scrollX || target.scrollY !== view.scrollY)) {
        moveCamera(target);
      }
    }
  });

  const pushScene = () => {
    if (!api || !saveCanvas.current || isDeletedBoard(storageId)) return;
    const elements = api.getSceneElementsIncludingDeleted();
    const versions = elements.reduce((total, element) => total + element.version, 0);
    if (versions === savedVersions.current) return;
    savedVersions.current = versions;
    const saved = saveCanvas.current?.(withCoveredText(elements));
    void pushSketch(elements);
    return saved;
  };

  /** Adds the text under each mark to what is saved. The scene never holds it, so no edit loops. */
  const withCoveredText = (elements: BoardElements) => {
    const layer = turnBoard.layer();
    const zoom = api?.getAppState().zoom.value ?? 1;
    const covered = (element: BoardElement) => {
      if (!layer || !isUserMark(element)) return null;
      const key = `${element.id}:${element.version}`;
      const known = coveredCache.current.get(key);
      if (known !== undefined) return known;
      const cards = [...turnBoard.cards(), ...renderedCardsIn(layer)];
      const text = coveredText(element, cards, layer, zoom);
      coveredCache.current.set(key, text);
      return text;
    };
    return toSavableElements(
      elements.map((element) => {
        const text = covered(element);
        return text === null
          ? element
          : { ...element, customData: { ...element.customData, t3Covers: text } };
      }),
    );
  };

  const pushSketch = async (elements: BoardElements) => {
    if (!api) return;
    const marks = unseenSketchMarks(elements, seenByAgent.current);
    if (marks.length === 0) return;
    // One picture per area, so marks far apart do not shrink into one tall frame.
    const sketchable = sketchableOf(elements);
    const areas = sketchAreas(
      marks.map((mark) => ({ id: mark.id, box: boxOf([mark]), updated: mark.updated })),
    ).map((area) => ({
      ...area,
      ...sketchFrame(sketchable, area.box, (element) => boxOf([element])),
    }));
    // Keyed by the content of all each picture draws, so the board moving it with the turns
    // does not draw it again, but a word added beside a mark does.
    const stamps = canvasMarkStamps(elements);
    const key = areas
      .map((area) => area.drawn.map((element) => `${element.id}:${stamps.get(element.id)}`).join())
      .join("|");
    if (key === lastSketch.current) return;
    lastSketch.current = key;
    const sketches = [];
    for (const area of areas) {
      const blob = await renderSketch(api, area.crop, area.drawn);
      if (blob.size <= SKETCH_MAX_BYTES) {
        sketches.push({ png: await readBase64(blob), marks: area.ids });
      }
    }
    if (sketches.length > 0) await saveCanvas.current?.([], sketches);
  };

  const reportPendingNotes = (count: number) => {
    if (count === pendingNotes.current) return;
    pendingNotes.current = count;
    turnBoard.reportPendingNotes(count);
  };

  /** Plays each drawing agent's cursor, from its chat card or the latest turn, to what it drew. */
  const showAgentPresence = (strokes: ReadonlyMap<string, ReadonlyArray<BoardElement>>) => {
    const layer = turnBoard.layer();
    if (!api || !layer || canvasThread === null || strokes.size === 0) return;
    const scene = api.getSceneElements();
    const zoom = api.getAppState().zoom.value;
    const latestTurn = turnBoxesOf(scene).get(turnBoard.cards().at(-1)?.id ?? "");
    for (const [by, pieces] of strokes) {
      // A label sits inside its shape, so the shape's outline covers it.
      const shapes = pieces.filter((piece) => !(piece.type === "text" && piece.containerId));
      const boxes = shapes.map((piece) => {
        const [minX, minY, maxX, maxY] = getCommonBounds([piece]);
        return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
      });
      const card = chatCardOf(scene, by);
      const start = card?.element ?? latestTurn;
      const target = boxes[0];
      if (target === undefined) continue;
      const from =
        start === undefined
          ? { x: target.x - PRESENCE_START_INSET_PX, y: target.y - PRESENCE_START_INSET_PX }
          : {
              x: start.x + start.width - PRESENCE_START_INSET_PX,
              y: start.y + start.height - PRESENCE_START_INSET_PX,
            };
      // The server stamps the drawing chat's thread id, so it names a thread or nothing.
      const name =
        readThreadShell(scopeThreadRef(canvasThread.environmentId, by as ThreadId))?.title ??
        card?.title ??
        "Agent";
      const stops = presence.current.stops;
      const stop = playAgentPresence(layer, {
        from,
        pieces: boxes,
        color: chatColorOf(by),
        name,
        zoom,
      });
      stops.add(stop);
      window.setTimeout(() => stops.delete(stop), AGENT_PRESENCE_MS);
    }
  };

  /** Takes in whatever is newer on the server. */
  const applyScene = useStableCallback((scene: ThreadCanvasScene) => {
    if (!api || api.getAppState().isLoading) {
      waitingScene.current = scene;
      return;
    }
    syncTurns();
    seenByAgent.current = { seen: scene.seen, seenMarks: scene.seenMarks };
    const local = api.getSceneElementsIncludingDeleted();
    const byId = new Map(local.map((element) => [element.id, element]));
    // The agent's newer write wins over a copy this client only shifted with the turns.
    const newer = (scene.elements as unknown as BoardElements).filter((remote) => {
      const mine = byId.get(remote.id);
      return (
        mine === undefined || mine.version < remote.version || isStaleDrawingCopy(mine, remote)
      );
    });
    const drawn = newer.filter((remote) => remote.customData?.t3Drawing !== undefined);
    // The server estimates text. This fits it to the real font, on the elements that came from it.
    const fitted = restoreElements(drawn, null, { refreshDimensions: true, repairBindings: true });
    const incoming = new Map<string, BoardElement>([
      ...newer.map((remote) => [remote.id, remote] as const),
      ...fitted.map((remote) => [remote.id, remote as BoardElement] as const),
    ]);
    const elements: BoardElements = [
      ...local.map((element) => incoming.get(element.id) ?? element),
      ...[...incoming.values()].filter((remote) => !byId.has(remote.id)),
    ];
    const threadKey =
      canvasThread === null ? null : `${canvasThread.environmentId}:${canvasThread.threadId}`;
    const firstScene = presence.current.thread !== threadKey;
    presence.current.thread = threadKey;
    if (incoming.size > 0) {
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
      syncTurns();
      if (anchorsKey !== null) {
        useCanvasAnchorsStore.getState().updateAnchors(anchorsKey, extractCanvasAnchors(elements));
      }
      if (!firstScene) showAgentPresence(agentStrokesOf(incoming.values(), byId));
    }
    // The first scene also means saving works, so marks made before it, like a draft's, go now.
    pushScene();
  });

  // A pending save still runs after unmount, so the last stroke survives sending a message.
  const saveBoard: BoardChange = (elements, appState) => {
    const versions = elements.reduce((total, element) => total + element.version, elements.length);
    const board = boardRef.current;
    const root = boardRootOf(board);
    if (api && root && board && !appState.isLoading) {
      if (draft) {
        syncFrames(api, root, elements, appState);
        reportDraftScene(elements);
      } else {
        const dragging = appState.selectedElementsAreBeingDragged;
        const resizing = appState.resizingElement !== null;
        if (versions !== lastVersions.current || (followAfterDrag.current && !dragging)) {
          followAfterDrag.current = followCardMoves(api, elements, followedCards, dragging);
        }
        // The scene finishes loading after the cards mount, and only then can they be placed.
        if (waitingScene.current !== null) {
          const scene = waitingScene.current;
          waitingScene.current = null;
          applyScene(scene);
        } else if (!workspaceMode && camera.current.latestTurn === null) syncTurns();
        else if (!workspaceMode && syncAfterResize.current && !resizing) {
          syncAfterResize.current = false;
          syncTurns();
        } else {
          // A workspace canvas has no turns to chase, so a pan or zoom only places the cards; an
          // edit also fits its markdown cards, below.
          placeCards(api, turnBoard, board, appState, surfaceActivation);
          settleRasterZoom(appState.zoom.value);
        }
        // Moving or resizing a turn is the reader taking over, so the camera stops chasing it.
        if (dragging || resizing) setFollowing(false);
        // Every tool but select draws or pans, so it reaches through the cards to the canvas.
        root.toggleAttribute("data-board-marking", appState.activeTool.type !== "selection");
        if (versions !== lastVersions.current) {
          reportPendingNotes(unseenMarks(elements, seenByAgent.current).length);
          const nextCards = canvasCardsOf(elements);
          setCards((current) => (sameCanvasCards(current, nextCards) ? current : nextCards));
          if (canvasThread !== null) {
            publishCanvasTerminals(canvasThread, canvasTerminalIdsOf(nextCards));
          }
          if (anchorsKey !== null) {
            // Dragging moves cards without changing their text, so it measures nothing.
            if (!dragging) fitMarkdownCards(api, turnBoard.layer());
            useCanvasAnchorsStore
              .getState()
              .updateAnchors(anchorsKey, extractCanvasAnchors(elements));
          }
          // A deleted element's citation has nothing left to point at.
          setCiteAnchors((current) => {
            const kept = current.filter((entry) =>
              elements.some((element) => element.id === entry.id && !element.isDeleted),
            );
            return kept.length === current.length ? current : kept;
          });
        }
        // Excalidraw has committed its menu by now, before paint: Cite goes in at the top of
        // its element menu, and T3's menu replaces its canvas menu.
        if (onCite && canvasThread !== null && isElementContextMenu(appState.contextMenu)) {
          insertCiteMenuItem(board, citeSelection);
        }
        const rightClick = pendingRightClick.current;
        const answered =
          rightClick !== null &&
          appState.contextMenu !== null &&
          appState.contextMenu !== rightClick.menuBefore;
        if (answered) pendingRightClick.current = null;
        if (
          answered &&
          canvasThread !== null &&
          newSurfaces.length > 0 &&
          isCanvasContextMenu(appState.contextMenu)
        ) {
          api.updateScene({
            appState: { contextMenu: null },
            captureUpdate: CaptureUpdateAction.NEVER,
          });
          void showCanvasMenu(rightClick);
        }
      }
    }
    // Only the camera moved: nothing to save, and serialising the scene would stall every pan.
    if (versions === lastVersions.current) return;
    lastVersions.current = versions;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      if (isDeletedBoard(storageId)) return;
      localStorage.setItem(
        storageKey,
        JSON.stringify(withoutTakenMarks(elements.filter((element) => !element.isDeleted))),
      );
      if (!draft) pushScene();
    }, BOARD_SAVE_DELAY_MS);
  };

  const followScroll = (scrollX: number, scrollY: number, zoom: BoardView["zoom"]) => {
    const board = boardRef.current;
    const root = boardRootOf(board);
    if (!api || !root || !board) return;
    const view = { scrollX, scrollY, zoom };
    if (draft) {
      publishFrames(api.getSceneElements(), root, view);
      return;
    }
    placeCards(api, turnBoard, board, view, surfaceActivation);
    settleRasterZoom(zoom.value);
    const { set } = camera.current;
    if (set?.scrollX === scrollX && set.scrollY === scrollY) return;
    cancelPan();
    if (workspaceMode) return;
    const target = latestTurnCamera(api, turnBoard, root, view);
    if (target) {
      setFollowing(Math.abs(target.scrollY - scrollY) * zoom.value < FOLLOW_TOLERANCE_PX);
    }
    const firstTurnId = turnBoard.cards()[0]?.id;
    const firstBox =
      firstTurnId === undefined ? undefined : turnBoxesOf(api.getSceneElements()).get(firstTurnId);
    if (firstBox !== undefined) {
      const viewportTop = -scrollY;
      const viewportHeight = board.getBoundingClientRect().height / zoom.value;
      if (viewportTop <= firstBox.y + viewportHeight * 0.5) {
        turnBoard.requestEarlierHistory();
      }
    }
  };

  const resetLayout = () => {
    if (!api) return;
    if (draft) {
      const elements = api.getSceneElements().filter((element) => framePiece(element) === null);
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
      return;
    }
    const all = api.getSceneElementsIncludingDeleted();
    const live = all.filter((element) => !element.isDeleted);
    const placed = resetTurnLayout(live.map(asBoardBox), measureCards(turnBoard));
    const byKey = new Map(placed.map((box) => [box.key, box]));
    const byTurnId = new Map(
      placed.flatMap((box) => (box.turnId === null ? [] : [[box.turnId, box] as const])),
    );
    const next = all.map((element) => {
      if (element.isDeleted) return element;
      const { turnId } = asBoardBox(element);
      const box = turnId !== null ? byTurnId.get(turnId) : byKey.get(element.id);
      if (box === undefined) return element;
      const anchor = box.anchor ?? null;
      const anchorMoved = box.turnId === null && !sameAnchor(turnAnchorOf(element), anchor);
      return newElementWith(element, {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        ...(anchorMoved ? { customData: withAnchor(element.customData, anchor) } : {}),
      });
    });
    api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER });
    syncTurns();
    panToLatest(false);
    if (!isDeletedBoard(storageId)) {
      localStorage.setItem(storageKey, JSON.stringify(withoutTakenMarks(api.getSceneElements())));
      pushScene();
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the scene lives outside React, so a chat state change must be pushed into it
  useEffect(() => {
    const root = boardRootOf(boardRef.current);
    if (!draft || !api || !root || api.getAppState().isLoading) return;
    syncFrames(api, root, api.getSceneElements(), api.getAppState());
  }, [api, draft]);

  // The composer sizes to its prompt, so its box follows every height change.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the composer and writes its height to the external scene
  useEffect(() => {
    const root = boardRootOf(boardRef.current);
    const stack = root?.querySelector<HTMLElement>('[data-chat-composer-stack="true"]');
    if (!draft || !api || !root || !stack) return;
    return observeResize(stack, () => {
      if (!api.getAppState().isLoading) {
        syncFrames(api, root, api.getSceneElements(), api.getAppState());
      }
    });
  }, [api, draft]);

  // Turns grow while they stream and when a disclosure opens, so the boxes follow every card.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the card store and writes measured card sizes to the external scene
  useEffect(() => {
    if (draft || !api) return;
    let stopObserving: ReadonlyArray<() => void> = [];
    const observeCards = () => {
      for (const stop of stopObserving) stop();
      // Observe every turn card plus the board and the card layer's positioning parent (`origin`),
      // so banner height changes, sidebar/panel resizes, and un-maximizing from w-0 re-place cards.
      const observed: HTMLElement[] = turnBoard.cards().map((card) => card.element);
      const board = boardRef.current;
      const origin = turnBoard.layer()?.parentElement ?? null;
      if (board) observed.push(board);
      if (origin && origin !== board) observed.push(origin);
      stopObserving = observed.length > 0 ? [observeResize(observed, () => syncTurns())] : [];
      syncTurns();
    };
    turnBoard.setPanToLatest(() => panToLatest(true));
    const unsubscribe = turnBoard.subscribe(observeCards);
    observeCards();
    return () => {
      unsubscribe();
      for (const stop of stopObserving) stop();
      cancelPan();
      pendingNotes.current = 0;
      turnBoard.reportPendingNotes(0);
    };
  }, [api, cancelPan, draft, panToLatest, syncTurns, turnBoard]);

  // The layer cards render into. The chat publishes it, so it can arrive after the board's cards,
  // and a remounted timeline publishes a new one; the board re-renders into whichever is current.
  const publishedLayer = useSyncExternalStore(turnBoard.subscribe, turnBoard.layer);
  const noteLayer = draft ? null : publishedLayer;
  // A card mounts without a box, so it is placed before it first paints; placeCards keeps it there.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- places the cards React just mounted in the card layer, which it never positions
  useLayoutEffect(() => {
    if (!api || !noteLayer || cards.length === 0) return;
    placeOverElements(noteLayer, api.getSceneElements());
  }, [api, cards, noteLayer]);

  // A card's text settles after it renders, as fonts and code load, so its box follows it. Only a
  // new or removed card, or the layer arriving, changes what is observed.
  const markdownCardKey = cards
    .flatMap((card) => (card.card.kind === "markdown" ? [card.id] : []))
    .join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes rendered cards and writes their fitted heights to the external scene
  useEffect(() => {
    if (!api || !noteLayer || markdownCardKey === "") return;
    const stops = [
      ...noteLayer.querySelectorAll<HTMLElement>('.canvas-card[data-canvas-card="markdown"] > *'),
    ].map((content) => observeResize(content, () => syncTurns()));
    return () => {
      for (const stop of stops) stop();
    };
  }, [api, markdownCardKey, noteLayer, syncTurns]);

  // A citation of a card shows that card: the board stops following turns and centres on it.
  const revealElement = useStableCallback((elementId: string) => {
    const root = boardRootOf(boardRef.current);
    const element = api?.getSceneElements().find((candidate) => candidate.id === elementId);
    if (!api || !root || element === undefined) return false;
    cancelPan();
    setFollowing(false);
    const zoom = api.getAppState().zoom.value;
    const rect = root.getBoundingClientRect();
    moveCamera({
      scrollX: rect.width / 2 / zoom - (element.x + element.width / 2),
      scrollY: Math.max(
        rect.height / 2 / zoom - (element.y + element.height / 2),
        TOPBAR_FALLBACK_PX / zoom - element.y,
      ),
    });
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the board with the module-level reveal a citation chip calls, outside React
  useEffect(() => (draft ? undefined : onCanvasReveal(revealElement)), [draft, revealElement]);

  /**
   * Quotes the selected elements through the composer, as Cite on selected text does. Each quote
   * gets an anchor over its element, which the citation's comment editor points at.
   */
  const citeSelection = useStableCallback(() => {
    if (!api || canvasThread === null || !onCite) return;
    const elements = api.getSceneElements();
    const { selectedElementIds } = api.getAppState();
    const cited = elements
      .filter(
        (element) =>
          selectedElementIds[element.id] && !(element.type === "text" && element.containerId),
      )
      .map((element) => ({ id: element.id, text: canvasCitationText(element, elements) }));
    api.updateScene({ appState: { contextMenu: null }, captureUpdate: CaptureUpdateAction.NEVER });
    if (cited.length === 0) return;
    const ids = new Set(cited.map((entry) => entry.id));
    flushSync(() =>
      setCiteAnchors((current) => [...current.filter((entry) => !ids.has(entry.id)), ...cited]),
    );
    for (const entry of cited) {
      const source = turnBoard
        .layer()
        ?.querySelector<HTMLElement>(`[data-canvas-cite-anchor="${CSS.escape(entry.id)}"]`);
      const viewport = source?.closest<HTMLElement>("[data-assistant-citation-viewport]");
      const text = source?.firstChild;
      const selector = createAssistantTextSelector(entry.text, 0, entry.text.length);
      if (!source || !viewport || !text || selector === null) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      onCite(
        { version: 1, ...canvasThread, messageId: MessageId.make(entry.id), ...selector },
        { source, range, viewport },
      );
    }
  });

  // Right-click on empty canvas shows the panel's new tabs, then Excalidraw's canvas menu on ask.
  const showCanvasMenu = useStableCallback(async (click: CanvasRightClick) => {
    if (!api) return;
    const at = { clientX: click.clientX, clientY: click.clientY };
    const point = viewportCoordsToSceneCoords(at, api.getAppState());
    const localApi = readLocalApi();
    if (!localApi) {
      openExcalidrawCanvasMenu(click.canvas, at);
      return;
    }
    const picked = await localApi.contextMenu.show(
      [
        ...newSurfaces.map((surface, index) => ({
          id: `surface:${index}`,
          label: surface.label,
          disabled: !surface.available,
        })),
        { id: "canvas-options", label: m(msg("Canvas options…")), separatorBefore: true },
      ],
      { x: click.clientX, y: click.clientY },
    );
    if (picked === "canvas-options") {
      openExcalidrawCanvasMenu(click.canvas, at);
      return;
    }
    const surface =
      picked === null ? undefined : newSurfaces[Number(picked.slice("surface:".length))];
    if (surface?.available) surface.place(point);
  });
  /**
   * Excalidraw's own hit test decides whether a right-click landed on an element, so the board
   * only notes where it was; when Excalidraw opens its canvas menu for it, T3's menu replaces it.
   */
  const pendingRightClick = useRef<(CanvasRightClick & { readonly menuBefore: unknown }) | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notes each right-click on Excalidraw's canvas, outside React, before Excalidraw handles it
  useEffect(() => {
    const board = boardRef.current;
    if (draft || !board || !api) return;
    const note = (event: MouseEvent) => {
      const canvas = event.target;
      pendingRightClick.current =
        canvas instanceof Element &&
        canvas.matches(".excalidraw__canvas.interactive") &&
        !isHandedToExcalidraw(event)
          ? {
              canvas,
              clientX: event.clientX,
              clientY: event.clientY,
              // A menu still open from an earlier right-click is not this one's answer.
              menuBefore: api.getAppState().contextMenu,
            }
          : null;
    };
    board.addEventListener("contextmenu", note, true);
    return () => board.removeEventListener("contextmenu", note, true);
  }, [api, draft]);

  const jumpToElement = useStableCallback(
    (elementId: string, options?: { readonly fit?: boolean }) => {
      const root = boardRootOf(boardRef.current);
      const element = api?.getSceneElements().find((candidate) => candidate.id === elementId);
      if (!api || !root || element === undefined) return false;
      setFollowing(false);
      const rect = root.getBoundingClientRect();
      const headerHeight =
        root.querySelector("[data-chat-header]")?.getBoundingClientRect().height ??
        TOPBAR_FALLBACK_PX;
      const currentZoom = api.getAppState().zoom.value;
      const padding = 72;
      const availWidth = Math.max(200, rect.width - 2 * padding);
      const availHeight = Math.max(
        200,
        rect.height - headerHeight - TOOLBAR_CLEARANCE_PX - padding,
      );
      const targetZoom = options?.fit
        ? Math.max(
            0.2,
            Math.min(
              1.1,
              availWidth / Math.max(1, element.width),
              availHeight / Math.max(1, element.height),
            ),
          )
        : currentZoom;
      const centerX = element.x + element.width / 2;
      const centerY = element.y + element.height / 2;
      const topClearance = (headerHeight + TOOLBAR_CLEARANCE_PX) / targetZoom;
      const centeredScrollY = rect.height / 2 / targetZoom - centerY;
      glideCamera({
        scrollX: rect.width / 2 / targetZoom - centerX,
        scrollY: options?.fit
          ? centeredScrollY + (headerHeight + TOOLBAR_CLEARANCE_PX) / 2 / targetZoom
          : // Screen top is (y + scrollY) * zoom, so a tall card's top stays below the chrome.
            Math.max(centeredScrollY, topClearance - element.y),
        ...(options?.fit ? { zoom: targetZoom } : {}),
      });
      return true;
    },
  );

  const zoomToFit = useStableCallback(() => {
    const root = boardRootOf(boardRef.current);
    if (!api || !root) return;
    const live = api.getSceneElements().filter((element) => !element.isDeleted);
    if (live.length === 0) {
      glideCamera({ scrollX: 0, scrollY: 0, zoom: 1 });
      return;
    }
    const [minX, minY, maxX, maxY] = getCommonBounds(live);
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const rect = root.getBoundingClientRect();
    const headerHeight =
      root.querySelector("[data-chat-header]")?.getBoundingClientRect().height ??
      TOPBAR_FALLBACK_PX;
    const padding = 80;
    const availWidth = Math.max(200, rect.width - 2 * padding);
    const availHeight = Math.max(200, rect.height - headerHeight - TOOLBAR_CLEARANCE_PX - padding);
    const targetZoom = Math.max(0.15, Math.min(1, availWidth / width, availHeight / height));
    glideCamera({
      scrollX: rect.width / 2 / targetZoom - (minX + width / 2),
      scrollY:
        (rect.height + headerHeight + TOOLBAR_CLEARANCE_PX) / 2 / targetZoom - (minY + height / 2),
      zoom: targetZoom,
    });
  });

  const addFrame = useStableCallback(
    (at?: { readonly x: number; readonly y: number }, name?: string) => {
      if (!api) return null;
      const scene = api.getSceneElements();
      const frameNames = scene.flatMap((el) =>
        el.type === "frame" && !el.isDeleted && typeof el.name === "string" ? [el.name] : [],
      );
      const view = api.getAppState();
      const zoom = view.zoom.value;
      const width = 960;
      const height = 640;
      const x = at ? at.x : -view.scrollX + (view.width / zoom - width) / 2;
      const y = at ? at.y : -view.scrollY + (view.height / zoom - height) / 2;
      const [element] = convertToExcalidrawElements([
        {
          type: "frame",
          name: name ?? nextDefaultName("Zone", frameNames),
          x,
          y,
          width,
          height,
          children: [],
        },
      ]);
      if (element === undefined) return null;
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), element],
        appState: { selectedElementIds: { [element.id]: true } },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      return element.id;
    },
  );

  const placeChatPin = useStableCallback(
    (
      thread: { readonly threadId: ThreadId; readonly title: string },
      at?: { readonly x: number; readonly y: number },
    ) => {
      if (!api) return null;
      return placeSurfaceCard(
        api,
        {
          kind: "surface",
          surface: { kind: "side-chat", threadId: thread.threadId },
          title: thread.title,
        },
        at ? { at } : { inView: true },
      );
    },
  );

  // The panel places surfaces through this board while it shows the thread.
  const canvasEnvironmentId = canvasThread?.environmentId ?? null;
  const canvasThreadId = canvasThread?.threadId ?? null;
  const onBoardActionsStable = useStableCallback((actions: WorkspaceBoardActions | null) =>
    onBoardActions?.(actions),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the mounted board with the panel's module-level placement action, a workspace canvas's anchors store, and terminal list until unmount
  useEffect(() => {
    if (canvasEnvironmentId === null || canvasThreadId === null || !api) return;
    const threadRef = { environmentId: canvasEnvironmentId, threadId: canvasThreadId };
    const unregister = registerCanvasBoard(threadRef, (card, where) => {
      placeSurfaceCard(api, card, where);
    });
    const actions: WorkspaceBoardActions | null = workspaceMode
      ? { jumpToElement, zoomToFit, addFrame, placeChatPin }
      : null;
    const boardKey = `${canvasEnvironmentId}:${canvasThreadId}`;
    if (actions !== null) {
      useCanvasAnchorsStore.getState().registerBoard({
        boardKey,
        environmentId: canvasEnvironmentId,
        boardId: canvasThreadId,
        actions,
        ...extractCanvasAnchors(api.getSceneElements()),
      });
      onBoardActionsStable(actions);
    }
    return () => {
      unregister();
      if (actions !== null) {
        onBoardActionsStable(null);
        useCanvasAnchorsStore.getState().unregisterBoard(boardKey);
      }
      // Without a board, its cards' terminals belong to the drawer again.
      publishCanvasTerminals(threadRef, []);
    };
  }, [
    addFrame,
    api,
    canvasEnvironmentId,
    canvasThreadId,
    jumpToElement,
    onBoardActionsStable,
    placeChatPin,
    workspaceMode,
    zoomToFit,
  ]);

  // Cards float above the canvas, so wheel and middle-button gestures over them still pan and zoom it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds a non-passive wheel listener to the card layer, which React cannot do
  useEffect(() => {
    if (draft || !api) return;
    let detach = () => {};
    const attach = () => {
      detach();
      const layer = turnBoard.layer();
      if (!layer) return;
      const forward = (event: WheelEvent) => {
        // Excalidraw mounts its canvas after handing over the api, so it is read per gesture.
        const canvas = boardRef.current?.querySelector(".excalidraw__canvas.interactive");
        if (!canvas || !wheelPansBoard(event, layer)) return;
        event.preventDefault();
        cancelPan();
        canvas.dispatchEvent(new WheelEvent("wheel", event));
      };
      layer.addEventListener("wheel", forward, { passive: false });
      const detachMiddleDrag = forwardCardMiddleDrag(layer, () => {
        cancelPan();
        return boardRef.current?.querySelector(".excalidraw__canvas.interactive") ?? null;
      });
      detach = () => {
        layer.removeEventListener("wheel", forward);
        detachMiddleDrag();
      };
    };
    const unsubscribe = turnBoard.subscribe(attach);
    attach();
    return () => {
      unsubscribe();
      detach();
    };
  }, [api, cancelPan, draft, turnBoard]);

  const yieldedCards = cardsShowingElsewhere(
    cards.flatMap((card) =>
      card.card.kind === "surface" && liveSurfaces.has(card.id)
        ? [{ id: card.id, ref: card.card.surface }]
        : [],
    ),
    preferredCard,
  );

  // Excalidraw reads shortcuts only while focus is inside it, and the composer holds focus by default.
  // Focus already inside Excalidraw stays: text being edited ends, and a popup like the font list
  // closes, when focus leaves it. A card's open block editor keeps focus, since leaving it saves.
  const takeFocus = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("[data-markdown-block-editor]"))
      return;
    const container = event.currentTarget.querySelector<HTMLElement>(".excalidraw-container");
    if (container && !container.contains(document.activeElement)) container.focus();
  };

  return (
    <div
      ref={boardRef}
      className="excalidraw-board pointer-events-auto absolute inset-0"
      data-excalidraw-board
      onPointerDownCapture={takeFocus}
    >
      {canvasThread === null ? null : (
        <ThreadCanvasSync target={canvasThread} onScene={applyScene} saveRef={saveCanvas} />
      )}
      <Excalidraw
        excalidrawAPI={setApi}
        initialData={initialData}
        onChange={saveBoard}
        onScrollChange={followScroll}
        theme={resolvedTheme}
        UIOptions={{ canvasActions: { toggleTheme: false } }}
      >
        <MainMenu>
          <MainMenu.DefaultItems.LoadScene />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.ClearCanvas />
          {workspaceMode ? (
            <MainMenu.Item onSelect={zoomToFit}>
              <T>Zoom to fit</T>
            </MainMenu.Item>
          ) : (
            <MainMenu.Item onSelect={resetLayout}>
              <T>Reset layout</T>
            </MainMenu.Item>
          )}
        </MainMenu>
      </Excalidraw>
      {canvasThread === null || draft || !api ? null : (
        <CanvasPlacement api={api} threadRef={canvasThread} boardRef={boardRef} layer={noteLayer} />
      )}
      {canvasThread === null || draft ? null : (
        <BoardActivityStrip
          environmentId={canvasThread.environmentId}
          // A chat shown in two cards is still one chat.
          threadIds={[
            ...new Set([
              ...(workspaceMode ? [] : [canvasThread.threadId]),
              ...cards.flatMap((card) =>
                card.card.kind === "surface" && card.card.surface.kind === "side-chat"
                  ? [card.card.surface.threadId as ThreadId]
                  : [],
              ),
            ]),
          ]}
          onShowChat={showChat}
        />
      )}
      {noteLayer === null || canvasThread === null || citeAnchors.length === 0
        ? null
        : createPortal(
            citeAnchors.map((entry) => {
              // Placed here for its first paint; placeCards keeps it over the element after.
              const element = api
                ?.getSceneElements()
                .find((candidate) => candidate.id === entry.id);
              return (
                <div
                  key={entry.id}
                  className="canvas-cite-anchor"
                  data-canvas-cite-anchor={entry.id}
                  data-assistant-citation-source={entry.id}
                  data-assistant-citation-environment={canvasThread.environmentId}
                  data-assistant-citation-thread={canvasThread.threadId}
                  hidden={element === undefined}
                  style={
                    element === undefined
                      ? undefined
                      : {
                          transform: `translate(${element.x}px, ${element.y}px)`,
                          width: element.width,
                          height: element.height,
                        }
                  }
                >
                  {entry.text}
                </div>
              );
            }),
            noteLayer,
          )}
      {noteLayer === null || canvasThread === null || cards.length === 0
        ? null
        : createPortal(
            cards.map((card) => {
              return (
                <div
                  key={card.id}
                  className="canvas-card bg-background text-foreground rounded-lg"
                  data-canvas-card={card.card.kind}
                  data-canvas-card-id={card.id}
                  data-canvas-chat={chatAccentOf(card) === undefined ? undefined : ""}
                  data-canvas-chat-focused={
                    card.card.kind === "surface" &&
                    card.card.surface.kind === "side-chat" &&
                    focusedChatThreadId !== null &&
                    card.card.surface.threadId === focusedChatThreadId
                      ? "true"
                      : undefined
                  }
                  // A card being used stays live past the cap until the pointer leaves it.
                  onPointerDownCapture={
                    card.card.kind === "surface"
                      ? (() => {
                          const surfaceCard = card.card;
                          return () => {
                            surfaceActivation.setInteracting(card.id);
                            if (anchorsKey !== null && surfaceCard.surface.kind === "side-chat") {
                              useCanvasAnchorsStore
                                .getState()
                                .focusChat(anchorsKey, surfaceCard.surface.threadId as ThreadId);
                            }
                          };
                        })()
                      : undefined
                  }
                  onPointerLeave={(event) => {
                    const cover =
                      event.currentTarget.querySelector<HTMLElement>(".canvas-card-cover");
                    if (cover) cover.hidden = false;
                    if (card.card.kind === "surface") surfaceActivation.setInteracting(null);
                  }}
                  style={chatAccentOf(card)}
                >
                  {card.card.kind === "surface" ? (
                    api && renderPanelSurface ? (
                      // Laid out at the settled zoom and scaled back, so the board's scale
                      // leaves it at its size while it rasterizes at screen resolution.
                      <div
                        className="canvas-card-raster"
                        style={
                          rasterZoom > 1
                            ? { zoom: rasterZoom, transform: `scale(${1 / rasterZoom})` }
                            : undefined
                        }
                      >
                        <CanvasSurfaceCardView
                          environmentId={canvasThread.environmentId}
                          threadId={canvasThread.threadId}
                          elementId={card.id}
                          cardJson={JSON.stringify(card.card)}
                          live={liveSurfaces.has(card.id)}
                          api={api}
                          renderPanelSurface={renderPanelSurface}
                          inAnotherCard={yieldedCards.has(card.id)}
                          onShowHere={setPreferredCard}
                        />
                      </div>
                    ) : null
                  ) : card.card.kind === "markdown" ? (
                    // A card is the agent's writing, so selecting in it offers the timeline's Cite.
                    <div
                      data-assistant-citation-source={card.id}
                      data-assistant-citation-environment={canvasThread.environmentId}
                      data-assistant-citation-thread={canvasThread.threadId}
                      // An open block editor grows as it is typed in; the card grows with it.
                      onInput={() => requestAnimationFrame(() => syncTurns())}
                    >
                      <ChatMarkdown
                        text={card.card.text}
                        // Agents write one item per line in a card; keep those lines apart.
                        lineBreaks
                        extensions={CANVAS_CARD_MARKDOWN_EXTENSIONS}
                        cwd={undefined}
                        environmentId={canvasThread.environmentId}
                        threadRef={canvasThread}
                        onEditBlock={(block) => editCardBlock(card, block)}
                      />
                    </div>
                  ) : (
                    <>
                      <HtmlRenderFrame
                        key={card.card.attachmentId}
                        environmentId={canvasThread.environmentId}
                        htmlRender={{
                          attachmentId: card.card.attachmentId,
                          title: card.card.title,
                          height: card.height - 2 * TURN_INSET_PX,
                        }}
                        threadRef={canvasThread}
                        // A page another chat drew keeps that chat's page state.
                        stateThreadRef={
                          card.card.owner === undefined
                            ? undefined
                            : { ...canvasThread, threadId: card.card.owner as ThreadId }
                        }
                      />
                      {/* An iframe keeps every pointer and wheel event, so the board would never
                          pan over the page. The cover passes those on; a click lifts it to use
                          the page until the pointer leaves the card. */}
                      <div
                        className="canvas-card-cover"
                        onPointerDown={(event) => {
                          if (event.button === 0) event.currentTarget.hidden = true;
                        }}
                      />
                    </>
                  )}
                </div>
              );
            }),
            noteLayer,
          )}
    </div>
  );
}
