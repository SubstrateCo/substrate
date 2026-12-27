import {
  referenceDocument,
  referenceDraftText,
  referenceEditorPosition,
  referenceSlice,
} from "./reference-editor-document";
import { WorkspaceReferenceNode } from "./workspace-reference-node";
import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { expect, test } from "bun:test";

test("channel and thread chips round-trip stable IDs and map caret offsets around atomic nodes", () => {
  const channel = "12345678-1234-1234-1234-123456789abc";
  const thread = "12345678-1234-1234-1234-123456789abd";
  const value = `See @[channel:${channel}] and @[thread:${thread}] today`;
  const doc = getSchema([StarterKit, WorkspaceReferenceNode]).nodeFromJSON(
    referenceDocument(value),
  );
  expect(doc.firstChild?.child(1).attrs).toMatchObject({ kind: "channel", id: channel });
  expect(doc.firstChild?.child(3).attrs).toMatchObject({ kind: "thread", id: thread });
  expect(referenceDraftText(doc)).toBe(value);
  const offset = value.indexOf(" and");
  expect(referenceDraftText(doc, referenceEditorPosition(doc, offset))).toBe(
    value.slice(0, offset),
  );
});

const schema = getSchema([StarterKit, WorkspaceReferenceNode]);

test("fenced code round-trips as a code block and maps caret offsets through the fences", () => {
  const value = "before\n```ts\nconst a = 1;\n\nreturn a;\n```\nafter";
  const doc = schema.nodeFromJSON(referenceDocument(value));
  expect(doc.child(1).type.name).toBe("codeBlock");
  expect(doc.child(1).attrs.language).toBe("ts");
  expect(doc.child(1).textContent).toBe("const a = 1;\n\nreturn a;");
  expect(referenceDraftText(doc)).toBe(value);
  for (const offset of [
    value.indexOf("const"),
    value.indexOf("return") + 3,
    value.indexOf("after"),
  ])
    expect(referenceDraftText(doc, referenceEditorPosition(doc, offset))).toBe(
      value.slice(0, offset),
    );
});

test("an unclosed or empty fence stays plain text, so the draft text does not change", () => {
  for (const value of ["```\nconst a = 1;", "```\n```", "```\n```\n```"]) {
    const doc = schema.nodeFromJSON(referenceDocument(value));
    doc.forEach((node) => expect(node.type.name).toBe("paragraph"));
    expect(referenceDraftText(doc)).toBe(value);
  }
});

test("a pasted code block keeps its fences and joins only its plain lines to the caret line", () => {
  const paste = (value: string, caret: number, text: string) => {
    const doc = schema.nodeFromJSON(referenceDocument(value));
    const selection = TextSelection.create(doc, referenceEditorPosition(doc, caret));
    const state = EditorState.create({ doc, selection });
    return referenceDraftText(state.tr.replaceSelection(referenceSlice(schema, text)).doc);
  };
  expect(paste("", 0, "```\ncode\n```")).toBe("```\ncode\n```");
  expect(paste("abcd", 2, "x\n```\ncode\n```\ny")).toBe("abx\n```\ncode\n```\nycd");
});

test("multiline paste joins the caret line without changing an adjacent reference token", () => {
  const token = "@[person:12345678-1234-1234-1234-123456789abc]";
  const value = `${token} before  after`;
  const caret = value.indexOf(" after");
  const doc = schema.nodeFromJSON(referenceDocument(value));
  const state = EditorState.create({
    doc,
    selection: TextSelection.create(doc, referenceEditorPosition(doc, caret)),
  });
  const pasted = state.tr.replaceSelection(
    referenceSlice(schema, "pasted first\npasted second"),
  ).doc;

  expect(referenceDraftText(pasted)).toBe(`${token} before pasted first\npasted second after`);
  expect(pasted.firstChild?.child(0).attrs).toMatchObject({
    kind: "person",
    id: "12345678-1234-1234-1234-123456789abc",
  });
});

test("multiline drafts retain each line when serialized for sending", () => {
  const value = "first line\nsecond line";
  const doc = schema.nodeFromJSON(referenceDocument(value));

  expect(referenceDraftText(doc)).toBe(value);
});
