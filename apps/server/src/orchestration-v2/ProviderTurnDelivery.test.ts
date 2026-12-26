import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ServerConfig from "../config.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Provider, Story, Thread } from "../../testkit/story/Story.ts";
import * as ThreadCanvasStore from "../canvas/ThreadCanvasStore.ts";
import { makePreviewFileEdits, PreviewFileEdits } from "../workspace/PreviewFileEdits.ts";

const canvasLayer = ThreadCanvasStore.layer.pipe(
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "turn-delivery-" })),
  Layer.provide(NodeServices.layer),
);

it.effect.each(["codex", "claudeAgent", "acp"])(
  "delivers pending edits after refusal and preserves concurrent edits for %s",
  (driver) =>
    Effect.gen(function* () {
      const threadId = Thread.ref("delivery");
      const edits = makePreviewFileEdits();
      yield* edits.record(threadId, "notes.md", "old\n", "first\n");
      const canvas = yield* ThreadCanvasStore.ThreadCanvasStore;
      const change = (version: number, text: string) =>
        canvas.saveFromClient({
          threadId,
          elements: [
            { id: "note", type: "text", version, text },
            {
              id: "stroke",
              type: "freedraw",
              version,
              points: [
                [0, 0],
                [version * 100, 20],
              ],
            },
          ],
          sketches: [{ png: Buffer.from("synthetic").toString("base64"), marks: ["stroke"] }],
        });
      yield* change(1, "First mark");
      let acknowledged = 0;
      const threadCanvas = Layer.succeed(ThreadCanvasStore.ThreadCanvasStore, {
        ...canvas,
        deliverToAgent: (input) =>
          canvas.deliverToAgent(input).pipe(
            Effect.map((delivery) =>
              delivery.note === ""
                ? delivery
                : {
                    ...delivery,
                    acknowledge: Effect.gen(function* () {
                      // The user edits both surfaces after the provider receives the first prompt.
                      if (++acknowledged === 1) {
                        yield* edits.record(threadId, "notes.md", "first\n", "second\n");
                        yield* change(2, "Second mark");
                      } else if (acknowledged === 2) {
                        yield* change(3, "Third mark");
                      }
                      yield* delivery.acknowledge;
                    }),
                  },
            ),
          ),
      });
      const story = Story.make({
        name: "turn-delivery",
        providers: { test: { driver } },
        threadCanvas,
      });
      const attachments = driver === "acp" ? [] : ["canvas-sketch-1.png"];
      const first = { threadId, text: /First mark[\s\S]*-old\n\+first/, attachments };
      const second = { threadId, text: /Second mark[\s\S]*-first\n\+second/, attachments };
      yield* story(
        Story.when(Thread.create(threadId)),
        Story.when(Thread.send(threadId, "/status")),
        Story.turnStarts(threadId, "/status"),
        Story.emit(Provider.turnCompleted(threadId)),
        Story.when(Thread.send(threadId, "inspect")),
        Story.call(Provider.startTurn, first),
        Story.fail(
          Provider.startTurn,
          Provider.startError("refused", { refusedBeforePrompt: true }),
        ),
        Story.runs(threadId, ["completed", "failed"]),
        Story.when(Thread.send(threadId, "retry")),
        Story.call(Provider.startTurn, first),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(threadId)),
        Story.when(Thread.steer(threadId, "redirect")),
        Story.call(Provider.steerTurn, second),
        Story.fail(Provider.steerTurn, Provider.steerDeclined()),
        Story.emit(Provider.turnCompleted(threadId)),
        Story.call(Provider.startTurn, second),
        Story.succeed(Provider.startTurn),
        Story.emit(Provider.turnRunning(threadId)),
        Story.when(Thread.steer(threadId, "continue")),
        Story.call(Provider.steerTurn, { threadId, text: /Third mark/, attachments }),
        Story.succeed(Provider.steerTurn),
        Story.when(Thread.steer(threadId, "done")),
        Story.call(Provider.steerTurn, { threadId, text: "done", attachments: [] }),
        Story.succeed(Provider.steerTurn),
      ).pipe(Effect.provideService(PreviewFileEdits, edits));
      assert.equal(acknowledged, 3);
      assert.equal((yield* edits.deliver(threadId)).note, "");
    }).pipe(Effect.provide(canvasLayer)),
);

it.effect("starts a queued plan with its admitted mode after the thread switches back", () => {
  const threadId = Thread.ref("queued-plan");
  return Story.make({
    wrapProjectionStore: (store) => ({
      ...store,
      getTurnStartContext: (id, runId) =>
        store.getTurnStartContext(id, runId).pipe(
          Effect.map((context) => ({
            ...context,
            runs: context.runs.map((run) =>
              run.ordinal === 1 && run.completedAt !== null
                ? { ...run, completedAt: DateTime.makeUnsafe(-1) }
                : run,
            ),
          })),
        ),
    }),
  })(
    Story.runningTurn(threadId, "first"),
    Story.when(Thread.setInteractionMode(threadId, "plan")),
    Story.when(Thread.queue(threadId, "plan")),
    Story.when(Thread.setInteractionMode(threadId, "default")),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.call(Provider.startTurn, {
      threadId,
      text: /server restarted since[\s\S]*plan$/,
      interactionMode: "plan",
    }),
    Story.succeed(Provider.startTurn),
    Story.emit(Provider.turnRunning(threadId)),
    Story.projection(threadId, ({ attempts, thread }) => {
      assert.equal(thread.interactionMode, "default");
      assert.equal(attempts.at(-1)?.startedModes?.interactionMode, "plan");
    }),
    Story.emit(Provider.turnCompleted(threadId)),
    Story.when(Thread.send(threadId, "continue")),
    Story.turnStarts(threadId, "continue"),
  );
});
