import { markdownTopLevelBlocks } from "@t3tools/shared/markdownBlocks";
import { splitMarkdown, withMarkdownDefinitions } from "@t3tools/shared/markdownChunks";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { describe, expect, it } from "vite-plus/test";

import { markdownTree } from "../../markdown/wordsHast";
import {
  blockEditorSlot,
  chunkBlockToFile,
  spliceMarkdownBlock,
  topLevelBlockRanges,
} from "./markdownBlockEdit";

const sources = (text: string, math = false) =>
  topLevelBlockRanges(
    markdownTree(text, { math }),
    markdownTopLevelBlocks(text, { math }),
    text,
  ).map((range) => (range === null ? null : text.slice(range.start, range.end)));

describe("topLevelBlockRanges", () => {
  it("gives each rendered top-level block its exact source", () => {
    const text = maskMarkdownFrontmatter(
      [
        "﻿---",
        "title: Notes",
        "---",
        "# Heading",
        "",
        "A paragraph",
        "over two lines.",
        "",
        "1. one",
        "2. [ ] two",
        "",
        "```mermaid",
        "graph TD; A-->B",
        "```",
        "",
        "| a | b |",
        "| - | - |",
        "| 1 | 2 |",
        "",
        "> [!NOTE]",
        "> quoted",
        "",
        "***",
        "",
        "$$",
        "x^2",
        "$$",
      ].join("\r\n"),
    );
    expect(sources(text, true)).toEqual([
      "# Heading",
      "A paragraph\r\nover two lines.",
      "1. one\r\n2. [ ] two",
      "```mermaid\r\ngraph TD; A-->B\r\n```",
      "| a | b |\r\n| - | - |\r\n| 1 | 2 |",
      "> [!NOTE]\r\n> quoted",
      "***",
      "$$\r\nx^2\r\n$$",
    ]);
  });

  it("leaves out what no block accounts for", () => {
    const text = [
      "Intro[^1] with [a link][ref].",
      "",
      "<details><summary>More</summary>Inside</details>",
      "",
      "<!-- note -->",
      "",
      "[ref]: https://example.com",
      "",
      "[^1]: A footnote.",
      "",
      "## After",
    ].join("\n");
    expect(sources(text)).toEqual(["Intro[^1] with [a link][ref].", null, null, null]);
  });

  it("pairs no element when the renderer dropped a parsed block", () => {
    const text = "Seed only\n\nFirst kept\n\nSecond kept";
    const tree = markdownTree(text);
    const kept = { ...tree, children: tree.children.slice(2) };
    const ranges = topLevelBlockRanges(kept, markdownTopLevelBlocks(text, { math: false }), text);
    expect(ranges).toEqual([null, null]);
  });

  it.each([
    [
      "an entity the rendered word lacks in source",
      "&#65;lpha\n\nAlpha later",
      false,
      [null, "Alpha later"],
    ],
    ["an HTML paragraph", "<p>Same</p>\n\nSame paragraph", false, [null, null]],
    [
      "HTML that renders two elements before one that renders none",
      "Before\n\n<p>First</p><p>Same</p>\n\nSame paragraph\n\n<script>ignored</script>",
      false,
      ["Before", null, null, null],
    ],
    ["a math fence before display math", "```math\nx\n```\n\n$$\ny\n$$", true, [null, "$$\ny\n$$"]],
  ])("never gives %s a later block's source", (_name, text, math, expected) => {
    expect(sources(text, math)).toEqual(expected);
  });
});

describe("blockEditorSlot", () => {
  it("stands in for the top-level element at that index", () => {
    const tree = markdownTree("First\n\nSecond\n\nThird");
    const slot = blockEditorSlot(tree, 1);
    expect(slot.replaces).toBe(true);
    const child = tree.children[slot.index];
    expect(child?.type === "element" && child.children).toEqual([
      { type: "text", value: "Second" },
    ]);
    expect(blockEditorSlot(tree, 3)).toEqual({ index: tree.children.length, replaces: false });
  });
});

describe("spliceMarkdownBlock", () => {
  it("replaces only the block's range", () => {
    const text = "Keep\r\n\r\nOld  \r\n\r\nKeep too";
    const start = text.indexOf("Old");
    expect(spliceMarkdownBlock(text, start, start + 3, "New\nlines")).toBe(
      "Keep\r\n\r\nNew\nlines  \r\n\r\nKeep too",
    );
  });
});

describe("chunkBlockToFile", () => {
  it("maps a block in a prepared chunk back to its place in the file", () => {
    const filler = Array.from(
      { length: 120 },
      (_, i) => `Paragraph ${i}: ${"word ".repeat(8)}`,
    ).join("\n\n");
    const file = `See [docs].\n\n${filler}\n\n# Later\n\nBody text\n\n[docs]: https://example.com/docs\n`;
    const { pieces, definitions } = splitMarkdown(file);
    expect(pieces.length).toBeGreaterThan(1);
    expect(definitions).not.toBe("");
    const offsetShift = definitions.length + 1;
    let chunkStart = 0;
    let mapped = 0;
    for (const piece of pieces) {
      const prepared = withMarkdownDefinitions(piece.text, definitions);
      const tree = markdownTree(prepared);
      const blocks = markdownTopLevelBlocks(prepared, { math: false });
      for (const range of topLevelBlockRanges(tree, blocks, prepared)) {
        if (range === null) continue;
        const block = { ...range, source: prepared.slice(range.start, range.end) };
        const inFile = chunkBlockToFile(block, chunkStart, offsetShift);
        expect(inFile && file.slice(inFile.start, inFile.end)).toBe(block.source);
        mapped++;
      }
      chunkStart += piece.text.length;
    }
    expect(mapped).toBe(123);
  });

  it("leaves out blocks from the prepended prefix", () => {
    expect(chunkBlockToFile({ start: 2, end: 6, source: "seed" }, 100, 10)).toBeNull();
  });
});
