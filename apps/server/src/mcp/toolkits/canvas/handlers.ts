import { isWorkspaceCanvasId } from "@t3tools/contracts/workspaceCanvas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { ThreadCanvasError } from "@t3tools/contracts/threadCanvas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  CANVAS_PREVIEW_MEASURE_PREFIX,
  canvasPreviewPage,
  previewRegion,
} from "../../../canvas/canvasPreviewPage.ts";
import { compileDiagram, DiagramError } from "../../../canvas/canvasDiagram.ts";
import { readCanvas } from "../../../canvas/threadCanvasScene.ts";
import { canvasSurfaceRefOfSpec } from "@t3tools/shared/canvasSurfaceCard";
import { canvasOf, sharedDrawingId } from "../../../canvas/sharedCanvas.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ThreadCanvasStore from "../../../canvas/ThreadCanvasStore.ts";
import * as WorkspaceCanvasStore from "../../../canvas/WorkspaceCanvasStore.ts";
import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { CanvasEditToolkit, CanvasPreviewToolkit, type CanvasToolkit } from "./tools.ts";

const isDiagramError = Schema.is(DiagramError);

const toFailure = (error: ThreadCanvasError) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });

const decodeClippedCards = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({ id: Schema.String, height: Schema.Number, neededHeight: Schema.Number }),
    ),
  ),
);

const previewFailure = (error: { readonly _tag: string; readonly message: string }) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });

const CARD_NEEDS = {
  file: "path, relative to the project root or absolute.",
  files: "nothing; path optionally opens a folder.",
  browser: "tabId, from preview_open.",
  terminal: "terminalId of an open terminal.",
  diff: "nothing.",
  "pull-request": "repository (owner/name) and number.",
  "pull-requests": "nothing.",
  chat: "threadId.",
  device: "nothing; device optionally picks one.",
} as const;

const handlers = {
  canvas_preview: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "canvas_preview");
      const canvas = yield* ThreadCanvasStore.ThreadCanvasStore;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const target = yield* canvasOf(thread.threadId);
      const canvasThreadId = target.threadId;
      const scene = yield* canvas.read(canvasThreadId).pipe(Effect.mapError(toFailure));
      const region = previewRegion(scene, {
        drawingId:
          input.drawingId === undefined
            ? undefined
            : sharedDrawingId(input.drawingId, thread.threadId, canvasThreadId),
        elements: input.elements,
        region: input.region,
      });
      if (region === null || region.width <= 0 || region.height <= 0) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Nothing on the canvas matches that drawingId, elements or region.",
        });
      }
      const pages = new Map<string, string | null>();
      for (const element of scene.elements) {
        const card = (element.customData as { t3Card?: { attachmentId?: unknown } } | undefined)
          ?.t3Card;
        if (element.isDeleted === true || typeof card?.attachmentId !== "string") continue;
        pages.set(card.attachmentId, yield* htmlRender.readStored(card.attachmentId));
      }
      const page = canvasPreviewPage({
        scene,
        region,
        appStylesheet: yield* htmlRender.appStylesheet,
        htmlOf: (attachmentId) => pages.get(attachmentId) ?? null,
      });
      const shot = yield* htmlRender
        .preview({ html: page.html, width: page.width, ownPage: true, localImages: false })
        .pipe(Effect.mapError(previewFailure));
      const report = shot.consoleMessages.find((message) =>
        message.text.startsWith(CANVAS_PREVIEW_MEASURE_PREFIX),
      );
      const clippedCards =
        report === undefined
          ? []
          : Option.getOrElse(
              decodeClippedCards(report.text.slice(CANVAS_PREVIEW_MEASURE_PREFIX.length)),
              () => [],
            );
      return {
        region,
        scale: page.scale,
        clippedCards,
        screenshot: {
          mimeType: "image/png" as const,
          data: shot.png,
          width: shot.width,
          height: shot.capturedHeight,
        },
      };
    }),
  ),
  canvas_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "canvas_read");
      const canvas = yield* ThreadCanvasStore.ThreadCanvasStore;
      const target = yield* canvasOf(thread.threadId);
      const canvasThreadId = target.threadId;
      const scene = yield* canvas.read(canvasThreadId).pipe(Effect.mapError(toFailure));
      // A drawing id also matches a delegated task's copy of it, `<id>~<owner>`.
      const read = readCanvas(scene, input);
      // A delegated task reads its parent's canvas but leaves the user's marks unseen, so the
      // parent still hears about them; a placed chat takes in the marks addressed to it. Only
      // the marks this result lists count as seen.
      if (canvasThreadId === thread.threadId || target.card !== null) {
        const delivery = yield* canvas
          .deliverToAgent({
            threadId: thread.threadId,
            message: "",
            picture: false,
            delivered: new Set(read.elements.map((element) => element.id)),
          })
          .pipe(Effect.mapError(toFailure));
        yield* delivery.acknowledge.pipe(Effect.mapError(toFailure));
      }
      const card =
        target.card === null
          ? undefined
          : scene.elements.find((element) => element.id === target.card);
      if (card === undefined) return read;
      // A chat placed on another thread's board answers from its card, not from the turns.
      return {
        ...read,
        yourCard: {
          id: target.card,
          x: Math.round(Number(card.x)),
          y: Math.round(Number(card.y)),
          width: Math.round(Number(card.width)),
          height: Math.round(Number(card.height)),
        },
        note: isWorkspaceCanvasId(canvasThreadId)
          ? `${read.note} You are a chat placed on this workspace canvas as the card yourCard. Your drawings land beside your card, and besideLatestTurn, belowLatestTurn and moveToLatestTurn mean beside or below your card.`
          : `${read.note} You are a chat placed on this board as the card yourCard; the turns are another chat's. Your drawings land beside your card, and besideLatestTurn, belowLatestTurn and moveToLatestTurn mean beside or below your card.`,
      };
    }),
  ),
  canvas_update: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "canvas_update");
      const canvas = yield* ThreadCanvasStore.ThreadCanvasStore;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const target = yield* canvasOf(thread.threadId);
      const canvasThreadId = target.threadId;
      // An html card's page becomes an attachment of the canvas thread, so every client of that
      // thread can load it. A card that names an existing attachment keeps it.
      if (input.diagram !== undefined && input.shapes !== undefined) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Send diagram or shapes, not both.",
        });
      }
      const diagram =
        input.diagram === undefined
          ? undefined
          : yield* Effect.try({
              try: () => compileDiagram(input.diagram!),
              catch: (error) =>
                new OrchestratorMcpFailure({
                  code: "invalid_request",
                  message: `Could not read the diagram: ${isDiagramError(error) ? error.message : String(error)}`,
                }),
            });
      // A pull request card resolves through the project of the board it lands on.
      const workspaceCanvases = yield* WorkspaceCanvasStore.WorkspaceCanvasStore;
      const workspaceProjectId = isWorkspaceCanvasId(canvasThreadId)
        ? yield* workspaceCanvases.get(canvasThreadId).pipe(
            Effect.map((record) => record?.projectId),
            Effect.orElseSucceed(() => undefined),
          )
        : undefined;
      const projectId =
        workspaceProjectId ??
        (yield* ThreadManagementService.ThreadManagementService.pipe(
          Effect.flatMap((threads) => threads.getThreadShell(canvasThreadId)),
          Effect.map((shell) => shell?.projectId),
          Effect.orElseSucceed(() => undefined),
        ));
      const shapes = yield* Effect.forEach(diagram ?? input.shapes ?? [], (shape) => {
        if (shape.type === "card") {
          if (shape.card === undefined) {
            return input.patch === true
              ? Effect.succeed(shape)
              : Effect.fail(
                  new OrchestratorMcpFailure({
                    code: "invalid_request",
                    message: `card shape ${shape.id} needs card.`,
                  }),
                );
          }
          const card =
            shape.card.kind === "pull-request" ? { ...shape.card, projectId } : shape.card;
          return canvasSurfaceRefOfSpec(card) === null
            ? Effect.fail(
                new OrchestratorMcpFailure({
                  code: "invalid_request",
                  message: `card shape ${shape.id} is missing what a ${card.kind} card needs: ${CARD_NEEDS[card.kind]}`,
                }),
              )
            : Effect.succeed({ ...shape, card });
        }
        if (shape.type !== "html" || shape.attachmentId !== undefined) return Effect.succeed(shape);
        if (shape.html === undefined) {
          return Effect.fail(
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message: `html shape ${shape.id} needs html or attachmentId.`,
            }),
          );
        }
        const { html, ...rest } = shape;
        return htmlRender.store({ threadId: canvasThreadId, html }).pipe(
          Effect.map(({ attachmentId }) => ({ ...rest, attachmentId })),
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: `Could not store the page of html shape ${shape.id}: ${String(error)}`,
              }),
          ),
        );
      });
      return yield* workspaceCanvases
        .writeBoard(
          canvasThreadId,
          canvas.draw({
            ...input,
            shapes,
            patch: diagram === undefined && (input.patch ?? input.shapes === undefined),
            arranged: diagram !== undefined,
            threadId: canvasThreadId,
            drawingId: sharedDrawingId(input.drawingId, thread.threadId, canvasThreadId),
            anchor: target.card ?? undefined,
            author: thread.threadId,
          }),
        )
        .pipe(Effect.mapError(toFailure));
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof CanvasToolkit.tools>;

export const layerEdit = McpToolAccess.toLayer(CanvasEditToolkit, {
  canvas_read: handlers.canvas_read,
  canvas_update: handlers.canvas_update,
});

export const layerPreview = McpToolAccess.toLayer(CanvasPreviewToolkit, {
  canvas_preview: handlers.canvas_preview,
});
