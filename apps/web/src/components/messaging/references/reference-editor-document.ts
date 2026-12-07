import { referenceTokenPattern } from "@substrate/contracts/messaging/references";

import { getTextBetween, type JSONContent } from "@tiptap/core";
import { Fragment, Slice, type Node, type Schema } from "@tiptap/pm/model";

export function referenceToken(node: Node): string {
  return `@[${node.attrs.kind}:${node.attrs.id}]`;
}

const fence = "```";
const fenceOpening = /^```([^\s`]*)$/;

function fenceOpen(node: Node): string {
  return `${fence}${node.attrs.language ?? ""}\n`;
}

function paragraph(line: string): JSONContent {
  const content: JSONContent[] = [];
  let offset = 0;
  for (const match of line.matchAll(referenceTokenPattern)) {
    if (match.index > offset) content.push({ type: "text", text: line.slice(offset, match.index) });
    const kind = match[1]!.toLowerCase();
    const id = match[2]!.toLowerCase();
    content.push({
      type: "workspaceReference",
      attrs: { kind, id },
    });
    offset = match.index + match[0].length;
  }
  if (offset < line.length) content.push({ type: "text", text: line.slice(offset) });
  return { type: "paragraph", content };
}

export function referenceDocument(value: string): JSONContent {
  const lines = value.split("\n");
  const content: JSONContent[] = [];
  for (let index = 0; index < lines.length; index++) {
    // Only a closed fence with at least one line becomes a code block, so the
    // document always serializes back to the same text.
    const language = lines[index + 1] === fence ? undefined : fenceOpening.exec(lines[index]!)?.[1];
    const close = language === undefined ? -1 : lines.indexOf(fence, index + 2);
    if (close < 0) {
      content.push(paragraph(lines[index]!));
      continue;
    }
    const text = lines.slice(index + 1, close).join("\n");
    content.push({
      type: "codeBlock",
      attrs: { language: language || null },
      content: text ? [{ type: "text", text }] : [],
    });
    index = close;
  }
  return { type: "doc", content };
}

/**
 * Draft text as a slice to insert at the caret. Open paragraph ends join the text
 * around the caret; a code block at either end stays a block of its own.
 */
export function referenceSlice(schema: Schema, text: string): Slice {
  const lines = Fragment.fromJSON(schema, referenceDocument(text).content);
  const open = (node: Node | null) => Number(node?.type.name === "paragraph");
  return new Slice(lines, open(lines.firstChild), open(lines.lastChild));
}

export function referenceDraftText(doc: Node, to = doc.content.size): string {
  return getTextBetween(
    doc,
    { from: 0, to },
    {
      blockSeparator: "\n",
      textSerializers: {
        workspaceReference: ({ node }) => referenceToken(node),
        hardBreak: () => "\n",
        codeBlock: ({ node, pos, range }) =>
          fenceOpen(node) +
          node.textContent.slice(0, Math.max(0, range.to - pos - 1)) +
          (range.to >= pos + node.nodeSize ? `\n${fence}` : ""),
      },
    },
  );
}

export function referenceEditorPosition(doc: Node, offset: number): number {
  let remaining = Math.max(0, offset);
  let position = Math.max(1, doc.content.size - 1);
  let found = false;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "codeBlock") {
      if (pos > 0) remaining--;
      const open = fenceOpen(node).length;
      const length = open + node.content.size + fence.length + 1;
      if (remaining <= length) {
        position = pos + 1 + Math.min(Math.max(0, remaining - open), node.content.size);
        found = true;
      }
      remaining -= length;
      return false;
    }
    if (node.isTextblock) {
      if (pos > 0) remaining--;
      if (remaining <= 0) {
        position = pos + 1;
        found = true;
      }
      return !found;
    }
    if (!node.isText && !node.isLeaf) return true;
    let length = node.text?.length ?? 0;
    if (node.type.name === "workspaceReference") length = referenceToken(node).length;
    if (node.type.name === "hardBreak") length = 1;
    if (remaining <= length) {
      position = pos + (node.isText ? remaining : Number(remaining > 0));
      found = true;
    }
    remaining -= length;
    return false;
  });
  return position;
}
