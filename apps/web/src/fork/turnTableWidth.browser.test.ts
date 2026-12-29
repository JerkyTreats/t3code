import "../index.css";

import { describe, expect, it } from "vite-plus/test";

import { TURN_COLUMN_WIDTH_PX, TURN_INSET_PX, TURN_MAX_WIDTH_PX } from "./turnBoard";
import { tableWidthOf } from "./turnTableWidth";

const DEFAULT_CARD_WIDTH = TURN_COLUMN_WIDTH_PX - 2 * TURN_INSET_PX;

function turnCard(cellsHtml: ReadonlyArray<string>, cardWidth = DEFAULT_CARD_WIDTH) {
  const card = document.createElement("div");
  card.className = "turn-card";
  card.dataset.placed = "true";
  card.style.width = `${cardWidth}px`;
  const headers = cellsHtml.map((_, index) => `<th>Column ${index + 1}</th>`).join("");
  const cells = cellsHtml.map((html) => `<td>${html}</td>`).join("");
  card.innerHTML = `<div class="messages-timeline-row-frame">
    <div class="chat-content-lane">
      <div class="chat-markdown">
        <div class="chat-markdown-table-container">
          <div style="overflow:auto">
            <table><thead><tr>${headers}</tr></thead><tbody><tr>${cells}</tr></tbody></table>
          </div>
        </div>
      </div>
    </div>
  </div>`;
  document.body.append(card);
  return card;
}

describe("tableWidthOf", () => {
  it("asks for room for a wide table, widens the lane to match, and converges cleanly", () => {
    const card = turnCard([
      '<span style="display:inline-block;width:240px"></span>',
      '<span style="display:inline-block;width:260px"></span>',
      '<span style="display:inline-block;width:260px"></span>',
      '<span style="display:inline-block;width:240px"></span>',
    ]);
    try {
      const container = card.querySelector<HTMLElement>(".chat-markdown-table-container")!;
      const wanted = tableWidthOf(card);
      expect(wanted).not.toBeNull();
      expect(wanted!).toBeGreaterThan(DEFAULT_CARD_WIDTH);
      expect(wanted!).toBeLessThan(TURN_MAX_WIDTH_PX - 2 * TURN_INSET_PX);
      expect(container.dataset.tableMeasure).toBeUndefined();

      card.style.width = `${wanted!}px`;
      const table = card.querySelector("table")!;
      expect(container.clientWidth).toBeGreaterThanOrEqual(table.offsetWidth - 1);
      expect(tableWidthOf(card)).toBeNull();
    } finally {
      card.remove();
    }
  });

  it("caps single-column prose at the 24rem cell cap so a 2-column table does not blow out", () => {
    const longProse = Array.from({ length: 40 }, () => "description").join(" ");
    const card = turnCard(["Short", longProse]);
    try {
      expect(tableWidthOf(card)).toBeNull();
    } finally {
      card.remove();
    }
  });

  it("widens the content lane when the reader resizes a turn card wider than comfortable width", () => {
    const card = turnCard(["A", "B", "C", "D"], DEFAULT_CARD_WIDTH);
    try {
      const lane = card.querySelector<HTMLElement>(".chat-content-lane")!;
      const comfortableLaneWidth = lane.clientWidth;
      card.style.width = "1400px";
      expect(lane.clientWidth).toBeGreaterThan(comfortableLaneWidth + 400);
      expect(lane.clientWidth).toBe(1300);
    } finally {
      card.remove();
    }
  });

  it("asks for nothing when every table fits", () => {
    const card = turnCard([
      '<span style="display:inline-block;width:200px"></span>',
      '<span style="display:inline-block;width:200px"></span>',
    ]);
    try {
      expect(tableWidthOf(card)).toBeNull();
    } finally {
      card.remove();
    }
  });

  it("stops at the widest turn the board lays out", () => {
    const card = turnCard(
      Array.from({ length: 6 }, () => '<span style="display:inline-block;width:320px"></span>'),
    );
    try {
      expect(tableWidthOf(card)).toBe(TURN_MAX_WIDTH_PX - 2 * TURN_INSET_PX);
    } finally {
      card.remove();
    }
  });
});
