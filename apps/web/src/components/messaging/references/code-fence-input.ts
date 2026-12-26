import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";

/**
 * The third backtick of a fence turns the line into a code block. Text before the
 * fence stays in its paragraph; text after it becomes the code.
 */
export function codeFenceInput(
  state: EditorState,
  from: number,
  to: number,
  text: string,
): Transaction | null {
  const codeBlock = state.schema.nodes.codeBlock;
  if (!codeBlock) return null;
  const $from = state.doc.resolve(from);
  const block = $from.parent;
  const offset = $from.parentOffset;
  if (text !== "`" || from !== to || block.type.name !== "paragraph") return null;
  if (block.textBetween(Math.max(0, offset - 2), offset) !== "``") return null;

  const rest = block.cut(offset).content.content;
  // A code block holds only text, so a line with a reference chip stays a paragraph.
  if (rest.some((node) => !node.isText && node.type.name !== "hardBreak")) return null;
  const code = rest.map((node) => node.text ?? "\n").join("");

  let lead = block.cut(0, offset - 2).content;
  if (lead.lastChild?.type.name === "hardBreak") lead = lead.cut(0, lead.size - 1);
  const start = $from.before();
  const tr = state.tr.replaceWith(start, $from.after(), [
    ...(lead.size ? [block.copy(lead)] : []),
    codeBlock.create(null, code ? state.schema.text(code) : null),
  ]);
  return tr.setSelection(TextSelection.create(tr.doc, start + (lead.size ? lead.size + 2 : 0) + 1));
}
