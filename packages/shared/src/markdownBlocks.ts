import type { RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

import { parseMarkdownWithMath } from "./markdownMath.ts";

const parser = unified().use(remarkParse).use(remarkGfm).freeze();
const COMMENTS_ONLY = /^\s*(?:<!--[\s\S]*?-->\s*)+$/;

/** A top-level block, the tag it renders as (null when HTML decides), and its source range. */
export interface MarkdownTopLevelBlock {
  readonly tag: string | null;
  readonly start: number;
  readonly end: number;
}

// Undefined for a block that renders nothing where it stands.
function tagOf(node: RootContent): string | null | undefined {
  switch (node.type) {
    case "heading":
      return `h${node.depth}`;
    case "paragraph":
      return "p";
    case "list":
      return node.ordered ? "ol" : "ul";
    case "code":
      return "pre";
    case "blockquote":
    case "table":
      return node.type;
    case "thematicBreak":
      return "hr";
    case "math":
      return "svg";
    case "html":
      return COMMENTS_ONLY.test(node.value) ? undefined : null;
    case "definition":
    case "footnoteDefinition":
    case "yaml":
      return undefined;
    default:
      return null;
  }
}

/** The top-level blocks of `source` that render an element, in order, with UTF-16 offsets. */
export function markdownTopLevelBlocks(
  source: string,
  { math }: { readonly math: boolean },
): MarkdownTopLevelBlock[] {
  // The parser drops a leading BOM from its offsets.
  const bom = source.startsWith("﻿") ? 1 : 0;
  const tree = math ? parseMarkdownWithMath(source) : parser.parse(source);
  return tree.children.flatMap((node) => {
    const tag = tagOf(node);
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    return tag === undefined || start === undefined || end === undefined
      ? []
      : [{ tag, start: start + bom, end: end + bom }];
  });
}
