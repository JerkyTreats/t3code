import { TURN_ANCHOR_KEY, turnAnchorOf } from "@t3tools/shared/threadCanvasDrawing";
import { describe, expect, it } from "vite-plus/test";

import {
  layoutTurns,
  resetTurnLayout,
  TURN_COLUMN_WIDTH_PX,
  TURN_GAP_PX,
  TURN_INSET_PX,
  type BoardBox,
} from "./turnBoard";

const measured = (id: string, height: number, requestedWidth: number | null = null) => ({
  id,
  height,
  requestedWidth,
});
const boxFor = (boxes: ReadonlyArray<BoardBox>, id: string) => {
  const box = boxes.find((candidate) => candidate.key === id);
  if (box === undefined) throw new Error(`No box for ${id}`);
  return box;
};
const mark = (key: string, x: number, y: number): BoardBox => ({
  key,
  turnId: null,
  requestedWidth: null,
  x,
  y,
  width: 40,
  height: 40,
});

describe("layoutTurns", () => {
  it("lands turns down the column", () => {
    const boxes = layoutTurns([], [measured("a", 100), measured("b", 200)]);
    expect(boxFor(boxes, "a")).toMatchObject({ x: -TURN_COLUMN_WIDTH_PX / 2, y: 0 });
    expect(boxFor(boxes, "b").y).toBe(100 + 2 * TURN_INSET_PX + TURN_GAP_PX);
  });

  it("leaves a moved turn where the reader put it and keeps the hole", () => {
    const start = layoutTurns([], [measured("a", 100), measured("b", 100)]);
    const moved = start.map((box) => (box.key === "a" ? { ...box, x: 900, y: 40 } : box));
    const next = layoutTurns(moved, [measured("a", 300), measured("b", 100)]);
    expect(boxFor(next, "a")).toMatchObject({ x: 900, y: 40 });
    expect(boxFor(next, "b").y).toBe(boxFor(start, "b").y);
  });

  it("carries marks with the turns below a turn that grows", () => {
    const start = layoutTurns([], [measured("a", 100), measured("b", 100)]);
    const b = boxFor(start, "b");
    const next = layoutTurns(
      [...start, mark("beside-a", 700, 10), mark("beside-b", 700, b.y + 5)],
      [measured("a", 250), measured("b", 100)],
    );
    expect(boxFor(next, "b").y).toBe(b.y + 150);
    expect(boxFor(next, "beside-b").y).toBe(b.y + 155);
    expect(boxFor(next, "beside-a").y).toBe(10);
  });

  it("lands a new turn under marks in the column but ignores marks beside it", () => {
    const start = layoutTurns([], [measured("a", 100)]);
    const a = boxFor(start, "a");
    const inTheWay = mark("in-the-way", 0, a.height + 100);
    const beside = mark("beside", TURN_COLUMN_WIDTH_PX, a.height + 900);
    const next = layoutTurns(
      [...start, inTheWay, beside],
      [measured("a", 100), measured("b", 100)],
    );
    expect(boxFor(next, "b").y).toBe(inTheWay.y + inTheWay.height + TURN_GAP_PX);
  });

  it("widens a turn when its agent asks and keeps it centered", () => {
    const start = layoutTurns([], [measured("a", 100)]);
    const next = layoutTurns(start, [measured("a", 100, 1400)]);
    expect(boxFor(next, "a")).toMatchObject({
      width: 1400 + 2 * TURN_INSET_PX,
      x: -(1400 + 2 * TURN_INSET_PX) / 2,
    });
  });

  it("keeps a turn's width when the reader manually resized it", () => {
    const start = layoutTurns([], [measured("a", 100, 1200)]);
    const wider = start.map((box) => (box.key === "a" ? { ...box, width: 1700 } : box));
    expect(boxFor(layoutTurns(wider, [measured("a", 100, 1300)]), "a").width).toBe(1700);
    const narrower = start.map((box) => (box.key === "a" ? { ...box, width: 700 } : box));
    expect(boxFor(layoutTurns(narrower, [measured("a", 100, 1100)]), "a").width).toBe(700);
  });

  it("places turns loaded from history above the turns they precede", () => {
    const start = layoutTurns([], [measured("b", 100)]);
    const next = layoutTurns(start, [measured("a", 100), measured("b", 100)]);
    expect(boxFor(next, "a").y).toBe(-(100 + 2 * TURN_INSET_PX + TURN_GAP_PX));
  });
});

describe("layoutTurns keeps content beside the turn it sits by", () => {
  const settle = (boxes: ReadonlyArray<BoardBox>, bHeight: number) =>
    layoutTurns(boxes, [measured("a", 100), measured("b", bHeight)]);
  const start = settle([], 1000);
  const b = boxFor(start, "b");
  const note = mark("note", 700, b.y + 900);

  it("puts a note beside a turn's lower part back where it was after the turn shrinks and grows", () => {
    const grown = settle(settle([...start, note], 555), 1000);
    expect(boxFor(grown, "note").y).toBe(note.y);
  });

  it("restores the note when the shrunk layout was saved and reloaded before the turn grew", () => {
    const reloaded = settle([...start, note], 555).map((box) => ({
      ...box,
      anchor: turnAnchorOf({
        customData: JSON.parse(JSON.stringify({ [TURN_ANCHOR_KEY]: box.anchor ?? undefined })),
      }),
    }));
    expect(boxFor(settle(reloaded, 1000), "note").y).toBe(note.y);
  });

  it("keeps a map of the agent's pieces and the user's notes beside one turn together as an earlier turn grows", () => {
    const piece = (key: string, y: number): BoardBox => ({ ...mark(key, 600, y), group: "map" });
    const map = [piece("map/high", 10), piece("map/low", b.y + 300), mark("note", 700, b.y + 300)];
    const grown = layoutTurns([...start, ...map], [measured("a", 250), measured("b", 1000)]);
    expect(boxFor(grown, "map/low").y).toBe(b.y + 450);
    expect(boxFor(grown, "note").y).toBe(b.y + 450);
    expect(boxFor(grown, "map/high").y).toBe(10);
  });
});

describe("layoutTurns with drawings", () => {
  it("keeps a drawing and a loose mark beside and below a turn in place as that turn grows", () => {
    const start = layoutTurns([], [measured("a", 100)]);
    const turnBottom = boxFor(start, "a").y + boxFor(start, "a").height;
    const piece = (key: string, y: number): BoardBox => ({ ...mark(key, 600, y), group: "map" });
    const grown = layoutTurns(
      [
        ...start,
        piece("map/top", turnBottom - 20),
        piece("map/low", turnBottom + 200),
        mark("loose", 600, turnBottom - 20),
      ],
      [measured("a", 300)],
    );
    expect(boxFor(grown, "map/top").y).toBe(turnBottom - 20);
    expect(boxFor(grown, "map/low").y).toBe(turnBottom + 200);
    expect(boxFor(grown, "loose").y).toBe(turnBottom - 20);
  });
});

describe("layoutTurns with a response region", () => {
  const card = (key: string, x: number, y: number, height: number, bottom: number): BoardBox => ({
    key,
    turnId: null,
    requestedWidth: null,
    group: "region",
    card: true,
    x,
    y,
    width: 400,
    height,
    anchor: { turn: "a", edge: "bottom", at: bottom, dy: y - bottom, x },
  });

  it("keeps a card that arrived inside a grown turn below it", () => {
    const [turn] = layoutTurns([], [measured("a", 600)]);
    // The server placed the card under the turn as it was saved, 600 px shorter than now.
    const stale = card("c", -200, 32 + 24, 300, 24);
    const boxes = layoutTurns([turn!, stale], [measured("a", 600)]);
    const bottom = 600 + 2 * TURN_INSET_PX;
    expect(boxFor(boxes, "c")).toMatchObject({
      y: bottom + 32,
      anchor: { turn: "a", at: bottom, dy: 32 },
    });
  });

  it("follows the turn as it grows and shrinks", () => {
    const [turn] = layoutTurns([], [measured("a", 100)]);
    const bottom = 100 + 2 * TURN_INSET_PX;
    const start = [turn!, card("c", -200, bottom + 32, 300, bottom)];
    const grown = layoutTurns(start, [measured("a", 500)]);
    expect(boxFor(grown, "c").y).toBe(500 + 2 * TURN_INSET_PX + 32);
    const shrunk = layoutTurns(grown, [measured("a", 50)]);
    expect(boxFor(shrunk, "c").y).toBe(50 + 2 * TURN_INSET_PX + 32);
  });

  it("leaves a card the user dragged off its anchor, anchored where they put it", () => {
    const [turn] = layoutTurns([], [measured("a", 100)]);
    const bottom = 100 + 2 * TURN_INSET_PX;
    const dragged = { ...card("c", -200, bottom + 32, 300, bottom), x: 1500, y: 40 };
    const boxes = layoutTurns([turn!, dragged], [measured("a", 500)]);
    expect(boxFor(boxes, "c")).toMatchObject({
      x: 1500,
      y: 40,
      anchor: { turn: "a", edge: "top", dy: 40 },
    });
  });

  it("moves a card down past a card above it that grew", () => {
    const [turn] = layoutTurns([], [measured("a", 100)]);
    const bottom = 100 + 2 * TURN_INSET_PX;
    const top = { ...card("top", -200, bottom + 32, 300, bottom), height: 700, grew: true };
    const under = card("under", -200, bottom + 32 + 300 + 32, 200, bottom);
    const beside = card("beside", 400, bottom + 32 + 300 + 32, 200, bottom);
    const lower = card("lower", -200, bottom + 32 + 300 + 32 + 200 + 32, 200, bottom);
    const boxes = layoutTurns([turn!, top, under, beside, lower], [measured("a", 100)]);
    expect(boxFor(boxes, "under")).toMatchObject({
      y: bottom + 32 + 700 + 32,
      anchor: { dy: 32 + 700 + 32 },
    });
    // The card pushed down pushes the one under it in turn.
    expect(boxFor(boxes, "lower").y).toBe(bottom + 32 + 700 + 32 + 200 + 32);
    expect(boxFor(boxes, "beside").y).toBe(bottom + 32 + 300 + 32);
  });

  it("lands the next turn below the region", () => {
    const [turn] = layoutTurns([], [measured("a", 100)]);
    const bottom = 100 + 2 * TURN_INSET_PX;
    const region = card("c", -200, bottom + 32, 300, bottom);
    const boxes = layoutTurns([turn!, region], [measured("a", 100), measured("b", 100)]);
    expect(boxFor(boxes, "b").y).toBe(bottom + 32 + 300 + TURN_GAP_PX);
  });
});

describe("layoutTurns with a box the user drew around a drawing", () => {
  it("grows the box when a card in it grows, and never shrinks it", () => {
    const holder: BoardBox = {
      key: "frame",
      turnId: null,
      requestedWidth: null,
      group: "org",
      holds: "org",
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    };
    const held: BoardBox = { ...mark("org/a", 24, 80), group: "org", width: 900, height: 700 };
    const grown = layoutTurns([holder, held], []);
    expect(boxFor(grown, "frame")).toMatchObject({ width: 24 + 900 + 24, height: 80 + 700 + 24 });
    const small = layoutTurns([holder, { ...held, width: 100, height: 100 }], []);
    expect(boxFor(small, "frame")).toMatchObject({ width: 800, height: 600 });
  });
});

describe("layoutTurns with labels", () => {
  it("moves a label with its anchored shape, even after the board refit its text", () => {
    const [turn] = layoutTurns([], [measured("a", 100)]);
    const bottom = 100 + 2 * TURN_INSET_PX;
    const shape: BoardBox = {
      ...mark("d/box", -200, bottom + 32),
      width: 400,
      height: 200,
      anchor: { turn: "a", edge: "bottom", at: bottom, dy: 32, x: -200 },
    };
    // Refitting the text nudged the label off the anchor the server gave it.
    const label: BoardBox = {
      ...mark("d/box/label", -60, bottom + 32 + 85),
      width: 120,
      height: 30,
      container: "d/box",
      anchor: { turn: "a", edge: "bottom", at: bottom, dy: 80, x: -63 },
    };
    const boxes = layoutTurns([turn!, shape, label], [measured("a", 1300)]);
    const grownBottom = 1300 + 2 * TURN_INSET_PX;
    expect(boxFor(boxes, "d/box").y).toBe(grownBottom + 32);
    expect(boxFor(boxes, "d/box/label")).toMatchObject({ x: -60, y: grownBottom + 32 + 85 });
  });

  it("puts a label found far from its shape back in the middle of it", () => {
    const shape: BoardBox = { ...mark("d/box", 0, 2000), width: 400, height: 200 };
    const label: BoardBox = {
      ...mark("d/box/label", 50, 900),
      width: 100,
      height: 40,
      container: "d/box",
    };
    const boxes = layoutTurns([shape, label], []);
    expect(boxFor(boxes, "d/box/label")).toMatchObject({ x: 150, y: 2080 });
  });
});

describe("layoutTurns with a region beside a turn", () => {
  it("keeps the region level with the turn's top as turns above it grow, whatever its own height", () => {
    const start = layoutTurns([], [measured("a", 100), measured("b", 100)]);
    const b = boxFor(start, "b");
    const beside: BoardBox = {
      ...mark("r/card", 462, b.y),
      width: 600,
      height: 900,
      card: true,
      anchor: { turn: "b", edge: "top", at: b.y, dy: 0, x: 462 },
    };
    const grown = layoutTurns([...start, beside], [measured("a", 700), measured("b", 1500)]);
    expect(boxFor(grown, "r/card").y).toBe(boxFor(grown, "b").y);
    expect(boxFor(grown, "r/card").y).toBe(b.y + 600);
  });

  it("moves a card beside a later turn below an earlier turn's card that grew into its place", () => {
    const start = layoutTurns([], [measured("a", 100), measured("b", 100)]);
    const a = boxFor(start, "a");
    const b = boxFor(start, "b");
    const beside = (key: string, turn: BoardBox, height: number): BoardBox => ({
      ...mark(key, 462, turn.y),
      width: 480,
      height,
      card: true,
      anchor: { turn: turn.key, edge: "top", at: turn.y, dy: 0, x: 462 },
    });
    // The earlier card's text fitted taller than the gap to the next turn.
    const tall = { ...beside("r/old", a, b.y - a.y + 300), grew: true };
    const moved = beside("r/moved", b, 200);
    const laid = layoutTurns([...start, tall, moved], [measured("a", 100), measured("b", 100)]);
    const old = boxFor(laid, "r/old");
    expect(boxFor(laid, "r/moved").y).toBeGreaterThanOrEqual(old.y + old.height);
    // A card that already sat against one that did not grow is where someone put it.
    const kept = layoutTurns(
      [...start, { ...tall, grew: false }, moved],
      [measured("a", 100), measured("b", 100)],
    );
    expect(boxFor(kept, "r/moved").y).toBe(b.y);
  });
});

describe("layoutTurns prevents overlapping and leapfrogging turns", () => {
  it("repairs overlapping and out-of-order in-column turns while leaving dragged turns put", () => {
    const start = layoutTurns([], [measured("a", 200), measured("b", 200), measured("c", 200)]);
    const dragged: BoardBox = {
      key: "d",
      turnId: "d",
      requestedWidth: null,
      x: 900,
      y: 120,
      width: TURN_COLUMN_WIDTH_PX,
      height: 200 + 2 * TURN_INSET_PX,
    };
    // Simulate a corrupted scene where b overlaps a and c leapfrogged above b.
    const corrupted: ReadonlyArray<BoardBox> = [
      boxFor(start, "a"),
      { ...boxFor(start, "b"), y: 50 },
      { ...boxFor(start, "c"), y: 20 },
      dragged,
    ];
    const repaired = layoutTurns(corrupted, [
      measured("a", 200),
      measured("b", 200),
      measured("c", 200),
      measured("d", 200),
    ]);
    const a = boxFor(repaired, "a");
    const b = boxFor(repaired, "b");
    const c = boxFor(repaired, "c");
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height + TURN_GAP_PX);
    expect(c.y).toBeGreaterThanOrEqual(b.y + b.height + TURN_GAP_PX);
    expect(boxFor(repaired, "d")).toMatchObject({ x: 900, y: 120 });
  });

  it("does not yank dragged off-column turns vertically when an in-column turn resizes", () => {
    const start = layoutTurns([], [measured("a", 200), measured("b", 200), measured("c", 200)]);
    const movedB = { ...boxFor(start, "b"), x: -1300 };
    const resized = layoutTurns(
      [boxFor(start, "a"), movedB, boxFor(start, "c")],
      [measured("a", 600), measured("b", 200), measured("c", 200)],
    );
    expect(boxFor(resized, "b")).toMatchObject({ x: -1300, y: movedB.y });
    expect(boxFor(resized, "c").y).toBe(boxFor(start, "c").y + 400);
  });

  it("stacks multiple turns loaded from history above an existing in-column turn without overlapping", () => {
    const start = layoutTurns([], [measured("c", 100)]);
    const c = boxFor(start, "c");
    const next = layoutTurns(start, [measured("a", 150), measured("b", 200), measured("c", 100)]);
    const a = boxFor(next, "a");
    const b = boxFor(next, "b");
    expect(b.y + b.height + TURN_GAP_PX).toBe(c.y);
    expect(a.y + a.height + TURN_GAP_PX).toBe(b.y);
  });

  it("keeps thread-start seated above the first real turn without shifting real turns down", () => {
    const start = layoutTurns([], [measured("a", 200), measured("b", 200)]);
    const aBefore = boxFor(start, "a");
    const bBefore = boxFor(start, "b");
    const withPrefix = layoutTurns(start, [
      measured("thread-start", 300),
      measured("a", 200),
      measured("b", 200),
    ]);
    const grownPrefix = layoutTurns(withPrefix, [
      measured("thread-start", 1200),
      measured("a", 200),
      measured("b", 200),
    ]);
    const prefix = boxFor(grownPrefix, "thread-start");
    expect(boxFor(grownPrefix, "a").y).toBe(aBefore.y);
    expect(boxFor(grownPrefix, "b").y).toBe(bBefore.y);
    expect(prefix.y + prefix.height + TURN_GAP_PX).toBe(aBefore.y);
  });

  it("ignores stale unloaded turn boxes below mounted turns when landing a new turn", () => {
    const start = layoutTurns([], [measured("a", 100)]);
    const a = boxFor(start, "a");
    const staleUnloaded: BoardBox = {
      key: "stale-old",
      turnId: "stale-old",
      requestedWidth: null,
      x: -TURN_COLUMN_WIDTH_PX / 2,
      y: 39_000,
      width: TURN_COLUMN_WIDTH_PX,
      height: 1_000,
    };
    const next = layoutTurns([a, staleUnloaded], [measured("a", 100), measured("b", 100)]);
    expect(boxFor(next, "b").y).toBe(a.y + a.height + TURN_GAP_PX);
  });

  it("resets mounted turns cleanly, moves anchored marks with them, and stacks unloaded turns above", () => {
    const start = layoutTurns([], [measured("a", 200), measured("b", 200)]);
    const oldA = { ...boxFor(start, "a"), y: 35_000 };
    const oldB = { ...boxFor(start, "b"), y: 34_000 };
    const note: BoardBox = {
      ...mark("note", 700, 35_040),
      anchor: { turn: "a", edge: "top", at: 35_000, dy: 40, x: 700 },
    };
    const unloaded: BoardBox = {
      key: "older",
      turnId: "older",
      requestedWidth: null,
      x: -1200,
      y: 39_000,
      width: TURN_COLUMN_WIDTH_PX,
      height: 500,
    };
    const reset = resetTurnLayout(
      [oldA, oldB, note, unloaded],
      [measured("a", 200), measured("b", 200)],
    );
    const a = boxFor(reset, "a");
    const b = boxFor(reset, "b");
    const older = boxFor(reset, "older");
    expect(a.y).toBe(0);
    expect(b.y).toBe(a.y + a.height + TURN_GAP_PX);
    expect(boxFor(reset, "note")).toMatchObject({ y: 40, anchor: { turn: "a", at: 0, dy: 40 } });
    expect(older).toMatchObject({
      x: -TURN_COLUMN_WIDTH_PX / 2,
      y: a.y - TURN_GAP_PX - older.height,
    });
  });

  it("lands a new turn below unloaded history instead of jumping back to y = 0 on top of older turns", () => {
    const older = layoutTurns([], [measured("old-1", 400), measured("old-2", 500)]);
    const old2 = boxFor(older, "old-2");
    const next = layoutTurns(older, [measured("new-turn", 300)]);
    expect(boxFor(next, "new-turn").y).toBe(old2.y + old2.height + TURN_GAP_PX);
  });

  it("self-heals overlapping or below-spine unloaded in-column turns above mounted turns while keeping dragged turns put", () => {
    const older1: BoardBox = {
      key: "old-1",
      turnId: "old-1",
      requestedWidth: null,
      x: -TURN_COLUMN_WIDTH_PX / 2,
      y: 0,
      width: TURN_COLUMN_WIDTH_PX,
      height: 400,
    };
    const older2: BoardBox = {
      key: "old-2",
      turnId: "old-2",
      requestedWidth: null,
      x: -TURN_COLUMN_WIDTH_PX / 2,
      y: 600,
      width: TURN_COLUMN_WIDTH_PX,
      height: 500,
    };
    const draggedOld: BoardBox = {
      key: "old-dragged",
      turnId: "old-dragged",
      requestedWidth: null,
      x: 1000,
      y: 800,
      width: TURN_COLUMN_WIDTH_PX,
      height: 300,
    };
    const mounted: BoardBox = {
      key: "cur",
      turnId: "cur",
      requestedWidth: null,
      x: -TURN_COLUMN_WIDTH_PX / 2,
      y: 0,
      width: TURN_COLUMN_WIDTH_PX,
      height: 300 + 2 * TURN_INSET_PX,
    };
    const healed = layoutTurns(
      [older1, older2, draggedOld, mounted],
      [measured("thread-start", 200), measured("cur", 300)],
    );
    const prefix = boxFor(healed, "thread-start");
    const cur = boxFor(healed, "cur");
    const h2 = boxFor(healed, "old-2");
    const h1 = boxFor(healed, "old-1");
    expect(prefix.y + prefix.height + TURN_GAP_PX).toBe(cur.y);
    expect(h2.y + h2.height + TURN_GAP_PX).toBeLessThanOrEqual(prefix.y);
    expect(h1.y + h1.height + TURN_GAP_PX).toBeLessThanOrEqual(h2.y);
    expect(boxFor(healed, "old-dragged")).toMatchObject({ x: 1000, y: 800 });
  });

  it("closes ghost gaps between adjacent in-column turns after thread-start clears or a turn collapses", () => {
    const initial = layoutTurns([], [measured("t1", 1000), measured("t2", 300)]);
    // Paginated reopen mounts thread-start above t2, pushing unloaded t1 upward.
    const paginated = layoutTurns(initial, [measured("thread-start", 500), measured("t2", 300)]);
    // Loading earlier turns drops thread-start and mounts t1 in its collapsed state.
    const reloaded = layoutTurns(
      paginated.filter((box) => box.turnId !== "thread-start"),
      [measured("t1", 200), measured("t2", 300)],
    );
    const t1 = boxFor(reloaded, "t1");
    const t2 = boxFor(reloaded, "t2");
    expect(t2.y).toBe(t1.y + t1.height + TURN_GAP_PX);
  });
});
