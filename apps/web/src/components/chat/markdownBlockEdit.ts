import type { ElementContent, Root } from "hast";
import type { MarkdownTopLevelBlock } from "@t3tools/shared/markdownBlocks";

/** A top-level Markdown block: its source and where that source sits in the rendered text. */
export interface MarkdownBlock {
  readonly start: number;
  readonly end: number;
  readonly source: string;
}

/** Saves a block's new source; false when the text changed since editing began. */
export type MarkdownBlockSave = (next: string) => boolean;

const FIRST_WORD = /[\p{L}\p{N}]{1,16}/u;

// From one text node, since text from neighbouring nodes can join in rendering only.
function firstWord(node: ElementContent): string | undefined {
  if (node.type === "text") return FIRST_WORD.exec(node.value)?.[0];
  if (node.type !== "element") return undefined;
  for (const child of node.children) {
    const word = firstWord(child);
    if (word !== undefined) return word;
  }
  return undefined;
}

/**
 * The source range of each top-level element of `tree`, in element order, or null for one no
 * block accounts for, such as raw HTML or the footnotes section. Each element takes the next of
 * `blocks`, parsed from `text`, that renders as its tag and holds the element's first word.
 */
export function topLevelBlockRanges(
  tree: Root,
  blocks: ReadonlyArray<MarkdownTopLevelBlock>,
  text: string,
): ReadonlyArray<{ readonly start: number; readonly end: number } | null> {
  let next = 0;
  return tree.children.flatMap((child) => {
    if (child.type !== "element") return [];
    // Rendered math holds glyphs, not its TeX.
    const word = child.tagName === "svg" ? undefined : firstWord(child);
    for (let index = next; index < blocks.length; index++) {
      const { tag, start, end } = blocks[index]!;
      if (tag !== child.tagName) continue;
      if (word !== undefined && !text.slice(start, end).includes(word)) continue;
      next = index + 1;
      return [{ start, end }];
    }
    return [null];
  });
}

/** Where the block editor goes among the tree's children: over its top-level element. */
export function blockEditorSlot(tree: Root, elementIndex: number) {
  let seen = 0;
  for (const [index, child] of tree.children.entries()) {
    if (child.type === "element" && seen++ === elementIndex) return { index, replaces: true };
  }
  return { index: tree.children.length, replaces: false };
}

/** Replaces `[start, end)` of `text` with `next`, keeping every other character. */
export function spliceMarkdownBlock(text: string, start: number, end: number, next: string) {
  return text.slice(0, start) + next + text.slice(end);
}

/**
 * Maps a block in a prepared file chunk to file offsets. Null for a block in the prefix the chunk
 * prepended, which is not in the file at that place.
 */
export function chunkBlockToFile(
  block: MarkdownBlock,
  chunkStart: number,
  offsetShift: number,
): MarkdownBlock | null {
  if (block.start < offsetShift) return null;
  const shift = chunkStart - offsetShift;
  return { start: block.start + shift, end: block.end + shift, source: block.source };
}
