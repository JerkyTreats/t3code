import "../index.css";

import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";

import type { MessagesTimelineRow } from "../components/chat/MessagesTimeline.logic";
import ExcalidrawBoard from "./ExcalidrawBoard";
import { TurnCards } from "./TurnCards";
import { createTurnBoard, TURN_INSET_PX } from "./turnBoard";

function userRow(id: string) {
  return {
    id,
    kind: "message",
    message: { id, role: "user", text: id },
  } as unknown as MessagesTimelineRow;
}

function Fixture(props: {
  board: ReturnType<typeof createTurnBoard>;
  rows: ReadonlyArray<MessagesTimelineRow>;
  onFollowChange: (following: boolean) => void;
  onLoadEarlier?: (() => void) | undefined;
}) {
  return (
    <div
      className="board-chrome"
      data-board-root
      style={{ position: "relative", width: 1200, height: 700, overflow: "hidden" }}
    >
      <ExcalidrawBoard
        draft={false}
        storageId="fixture"
        turnBoard={props.board}
        canvasThread={null}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          overflow: "hidden",
          pointerEvents: "none",
          zIndex: 3,
        }}
      >
        <TurnCards
          board={props.board}
          rows={props.rows}
          renderRow={({ item }) => <div style={{ height: 400 }}>{item.id}</div>}
          header={null}
          footer={null}
          onFollowChange={props.onFollowChange}
          onReady={() => {}}
          onLoadEarlier={props.onLoadEarlier}
        />
      </div>
    </div>
  );
}

const cardRect = (id: string) =>
  document.querySelector(`[data-turn-card="${id}"]`)?.getBoundingClientRect();

const interactiveCanvas = () =>
  document.querySelector<HTMLCanvasElement>(".excalidraw__canvas.interactive");

describe("TurnCards on the board", () => {
  it("lands turns down the board, pans to the latest, and pans when wheeled over a card", async () => {
    await page.viewport(1400, 900);
    const board = createTurnBoard();
    const onFollowChange = vi.fn();
    const first = [userRow("one"), userRow("two")];
    await using screen = await render(
      <Fixture board={board} rows={first} onFollowChange={onFollowChange} />,
    );

    await vi.waitFor(() => {
      const two = cardRect("two");
      expect(document.querySelector('[data-turn-card="two"]')).toHaveProperty(
        "dataset.placed",
        "true",
      );
      expect(two?.top).toBeLessThan(200);
    });
    expect(cardRect("one")!.bottom).toBeLessThan(cardRect("two")!.top);

    await screen.rerender(
      <Fixture board={board} rows={[...first, userRow("three")]} onFollowChange={onFollowChange} />,
    );
    await vi.waitFor(() => expect(cardRect("three")?.top).toBeLessThan(200), { timeout: 2000 });

    const before = cardRect("three")!.top;
    const card = document.querySelector('[data-turn-card="three"]')!;
    const wheel = new WheelEvent("wheel", { deltaY: -300, bubbles: true, cancelable: true });
    card.dispatchEvent(wheel);
    await vi.waitFor(() => expect(cardRect("three")!.top).toBeGreaterThan(before + 100));
    expect(wheel.defaultPrevented).toBe(true);
    expect(interactiveCanvas()).not.toBeNull();
    await vi.waitFor(() => expect(onFollowChange).toHaveBeenCalledWith(false));

    board.panToLatest();
    await vi.waitFor(() => expect(cardRect("three")!.top).toBeLessThan(200), { timeout: 2000 });
    expect(onFollowChange).toHaveBeenLastCalledWith(true);
  });

  it("moves a turn with its box when the reader drags it aside, and leaves the others", async () => {
    await page.viewport(1400, 900);
    const rows = [userRow("one"), userRow("two")];
    await using _screen = await render(
      <Fixture board={createTurnBoard()} rows={rows} onFollowChange={() => {}} />,
    );
    await vi.waitFor(() => {
      expect(document.querySelector('[data-turn-card="two"]')).toHaveProperty(
        "dataset.placed",
        "true",
      );
      expect(cardRect("two")?.top).toBeLessThan(200);
      expect(interactiveCanvas()).not.toBeNull();
    });
    const canvas = interactiveCanvas()!;
    const card = cardRect("two")!;
    const two = { left: card.left, top: card.top };
    const one = cardRect("one")!.top;
    const bounds = canvas.getBoundingClientRect();
    const grab = { x: card.left - TURN_INSET_PX - bounds.left, y: card.top + 100 - bounds.top };
    const surface = page.elementLocator(canvas);
    await userEvent.dragAndDrop(surface, surface, {
      sourcePosition: grab,
      targetPosition: { x: grab.x + 220, y: grab.y },
      force: true,
    });

    await vi.waitFor(() => expect(cardRect("two")!.left).toBeGreaterThan(two.left + 150));
    expect(cardRect("two")!.top).toBeCloseTo(two.top, 0);
    expect(cardRect("one")!.top).toBeCloseTo(one, 0);
  });

  it("keeps the layout across a remount, because the scene is saved per thread", async () => {
    await page.viewport(1400, 900);
    const rows = [userRow("one")];
    await using _screen = await render(
      <Fixture board={createTurnBoard()} rows={rows} onFollowChange={() => {}} />,
    );
    await vi.waitFor(() =>
      expect(document.querySelector('[data-turn-card="one"]')).toHaveProperty(
        "dataset.placed",
        "true",
      ),
    );
    await vi.waitFor(() =>
      expect(localStorage.getItem("t3code:demo:turn-board:fixture")).toContain("t3Turn"),
    );
  });

  it("lets clicks reach a visible bottom terminal drawer over the board, and pass through when inert", async () => {
    await page.viewport(1200, 700);
    const onHide = vi.fn();

    function DrawerFixture({ visible, marking = false }: { visible: boolean; marking?: boolean }) {
      return (
        <div
          className="board-chrome pointer-events-none relative flex flex-col"
          data-board-root="true"
          data-board-marking={marking ? "" : undefined}
          style={{ width: 1200, height: 700, overflow: "hidden" }}
        >
          <ExcalidrawBoard
            draft={false}
            storageId="drawer-hit-test"
            turnBoard={createTurnBoard()}
            canvasThread={null}
          />
          <div className="flex-1" />
          <div inert={!visible} className="grid shrink-0 overflow-clip">
            <div className="min-h-0 overflow-clip">
              <aside
                data-thread-terminal-drawer
                data-terminal-owner="drawer"
                className="relative z-45 flex h-40 items-start justify-end bg-background p-2"
              >
                <button type="button" data-testid="hide-terminal" onClick={onHide}>
                  Hide Terminal
                </button>
              </aside>
            </div>
          </div>
        </div>
      );
    }

    await using screen = await render(<DrawerFixture visible />);
    await vi.waitFor(() => expect(interactiveCanvas()).not.toBeNull());

    const button = screen.container.querySelector<HTMLButtonElement>(
      '[data-testid="hide-terminal"]',
    )!;
    const rect = button.getBoundingClientRect();
    expect(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)).toBe(
      button,
    );
    await userEvent.click(button);
    expect(onHide).toHaveBeenCalledTimes(1);

    await screen.rerender(<DrawerFixture visible marking />);
    expect(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)).toBe(
      button,
    );

    await screen.rerender(<DrawerFixture visible={false} />);
    expect(
      document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
    ).not.toBe(button);
  });

  it("requests earlier history when panning up past the topmost loaded turn", async () => {
    await page.viewport(1400, 900);
    const board = createTurnBoard();
    const onLoadEarlier = vi.fn();
    await using _screen = await render(
      <Fixture
        board={board}
        rows={[userRow("latest-1"), userRow("latest-2")]}
        onFollowChange={() => {}}
        onLoadEarlier={onLoadEarlier}
      />,
    );
    await vi.waitFor(() => {
      expect(document.querySelector('[data-turn-card="latest-2"]')).toHaveProperty(
        "dataset.placed",
        "true",
      );
      expect(interactiveCanvas()).not.toBeNull();
    });

    const card = document.querySelector('[data-turn-card="latest-2"]')!;
    card.dispatchEvent(new WheelEvent("wheel", { deltaY: -800, bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(onLoadEarlier).toHaveBeenCalled(), { timeout: 2000 });
  });

  it("keeps turn cards aligned with their boxes when a banner shifts the timeline container", async () => {
    await page.viewport(1400, 900);
    const board = createTurnBoard();

    function BannerFixture({ bannerHeight }: { bannerHeight: number }) {
      return (
        <div
          className="board-chrome relative flex flex-col"
          data-board-root
          style={{ width: 1200, height: 700, overflow: "hidden" }}
        >
          <ExcalidrawBoard
            draft={false}
            storageId="banner-alignment"
            turnBoard={board}
            canvasThread={null}
          />
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              flexDirection: "column",
              overflow: "clip",
              pointerEvents: "none",
              zIndex: 3,
            }}
          >
            {bannerHeight > 0 ? <div style={{ height: bannerHeight, flexShrink: 0 }} /> : null}
            <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
              <TurnCards
                board={board}
                rows={[userRow("one"), userRow("two")]}
                renderRow={({ item }) => <div style={{ height: 200 }}>{item.id}</div>}
                header={null}
                footer={null}
                onFollowChange={() => {}}
                onReady={() => {}}
              />
            </div>
          </div>
        </div>
      );
    }

    await using screen = await render(<BannerFixture bannerHeight={0} />);
    await vi.waitFor(() => {
      expect(document.querySelector('[data-turn-card="two"]')).toHaveProperty(
        "dataset.placed",
        "true",
      );
    });
    const topBefore = cardRect("two")!.top;

    await screen.rerender(<BannerFixture bannerHeight={64} />);
    await vi.waitFor(() => expect(cardRect("two")!.top).toBeCloseTo(topBefore, 0));
  });

  it("widens a turn for a wide markdown table and lets the reader resize it further", async () => {
    await page.viewport(1600, 900);
    const board = createTurnBoard();

    await using _screen = await render(
      <div
        className="board-chrome"
        data-board-root
        style={{ position: "relative", width: 1600, height: 700, overflow: "hidden" }}
      >
        <ExcalidrawBoard
          draft={false}
          storageId="table-resize"
          turnBoard={board}
          canvasThread={null}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            overflow: "hidden",
            pointerEvents: "none",
            zIndex: 3,
          }}
        >
          <TurnCards
            board={board}
            rows={[userRow("wide-table")]}
            renderRow={() => (
              <div className="messages-timeline-row-frame">
                <div className="chat-content-lane">
                  <div className="chat-markdown">
                    <div className="chat-markdown-table-container">
                      <div style={{ overflow: "auto" }}>
                        <table>
                          <thead>
                            <tr>
                              <th>Col 1</th>
                              <th>Col 2</th>
                              <th>Col 3</th>
                              <th>Col 4</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td>
                                <span style={{ display: "inline-block", width: 240 }} />
                              </td>
                              <td>
                                <span style={{ display: "inline-block", width: 240 }} />
                              </td>
                              <td>
                                <span style={{ display: "inline-block", width: 240 }} />
                              </td>
                              <td>
                                <span style={{ display: "inline-block", width: 240 }} />
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
            header={null}
            footer={null}
            onFollowChange={() => {}}
            onReady={() => {}}
          />
        </div>
      </div>,
    );

    const card = () => document.querySelector<HTMLElement>('[data-turn-card="wide-table"]');
    const lane = () => card()?.querySelector<HTMLElement>(".chat-content-lane");
    const table = () => card()?.querySelector<HTMLTableElement>("table");

    await vi.waitFor(() => {
      expect(card()?.dataset.placed).toBe("true");
      expect(lane()!.clientWidth).toBeGreaterThan(950);
      expect(lane()!.clientWidth).toBeGreaterThanOrEqual(table()!.offsetWidth - 1);
    });

    const canvas = interactiveCanvas()!;
    const bounds = canvas.getBoundingClientRect();
    const initialLaneWidth = lane()!.clientWidth;
    const before = card()!.getBoundingClientRect();
    // Click the turn box border to select it, then drag its east resize handle (4px outside stroke) outward.
    const edge = {
      x: before.right + TURN_INSET_PX - bounds.left,
      y: before.top + before.height / 2 - bounds.top,
    };
    const handle = { x: edge.x + 6, y: edge.y };
    const surface = page.elementLocator(canvas);
    await userEvent.click(surface, { position: edge, force: true });
    await userEvent.dragAndDrop(surface, surface, {
      sourcePosition: handle,
      targetPosition: { x: handle.x + 160, y: handle.y },
      force: true,
    });

    await vi.waitFor(() => expect(lane()!.clientWidth).toBeGreaterThan(initialLaneWidth + 100));
  });
});
