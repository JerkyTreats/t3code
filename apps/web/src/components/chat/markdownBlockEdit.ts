import type { ElementContent, Root } from "hast";
import type { MarkdownTopLevelBlock } from "@t3tools/shared/markdownBlocks";

/** A top-level Markdown block: its source and where that source sits in the rendered text. */
export interface MarkdownBlock {
  readonly start: number;
  readonly end: number;
  readonly source: string;
}

/** Saves a block's new source; false when the text changed since editing began. */
export type MarkdownBlockSave = (next: string) => boolean | Promise<boolean>;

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
 * The source range of each top-level element of `tree`, in element order, or null for one that
 * cannot be edited. The nth element pairs with the nth of `blocks`, parsed from `text`, when it
 * renders as that block's tag and the block holds the element's first word. The trailing
 * footnotes section has no block. When the counts differ, no element pairs.
 */
export function topLevelBlockRanges(
  tree: Root,
  blocks: ReadonlyArray<MarkdownTopLevelBlock>,
  text: string,
): ReadonlyArray<{ readonly start: number; readonly end: number } | null> {
  const elements = tree.children.filter((child) => child.type === "element");
  const paired = elements.filter((child) => child.properties.dataFootnotes === undefined);
  if (paired.length !== blocks.length) return elements.map(() => null);
  // Raw HTML renders any number of elements, so nothing pairs from the first HTML block on.
  const firstHtml = blocks.findIndex((block) => block.tag === null);
  return elements.map((child, index) => {
    if (firstHtml !== -1 && index >= firstHtml) return null;
    const block = blocks[index];
    if (!block || block.tag !== child.tagName) return null;
    // Rendered math holds glyphs, not its TeX.
    const word = child.tagName === "svg" ? undefined : firstWord(child);
    if (word !== undefined && !text.slice(block.start, block.end).includes(word)) return null;
    return { start: block.start, end: block.end };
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
