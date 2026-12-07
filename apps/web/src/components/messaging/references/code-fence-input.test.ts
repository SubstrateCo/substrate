import { codeFenceInput } from "./code-fence-input";
import {
  referenceDocument,
  referenceDraftText,
  referenceEditorPosition,
} from "./reference-editor-document";
import { WorkspaceReferenceNode } from "./workspace-reference-node";
import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { expect, test } from "bun:test";

const schema = getSchema([StarterKit, WorkspaceReferenceNode]);

function typeBacktick(value: string, caret = value.length) {
  const doc = schema.nodeFromJSON(referenceDocument(value));
  const position = referenceEditorPosition(doc, caret);
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, position) });
  const tr = codeFenceInput(state, position, position, "`");
  return (
    tr && { text: referenceDraftText(tr.doc), caret: referenceDraftText(tr.doc, tr.selection.from) }
  );
}

test("the third backtick opens an empty code block with the caret inside it", () => {
  expect(typeBacktick("``")).toEqual({ text: "```\n\n```", caret: "```\n" });
});

test("a fence typed after text keeps that text above the code block", () => {
  expect(typeBacktick("run this ``")).toEqual({
    text: "run this \n```\n\n```",
    caret: "run this \n```\n",
  });
});

test("a fence typed before text moves the rest of the line into the code block", () => {
  expect(typeBacktick("``const a = 1", 2)).toEqual({
    text: "```\nconst a = 1\n```",
    caret: "```\n",
  });
});

test("two backticks do not open a code block", () => {
  expect(typeBacktick("`")).toBeNull();
});

test("a line with a reference chip after the fence stays a paragraph", () => {
  expect(typeBacktick("``@[channel:12345678-1234-1234-1234-123456789abc]", 2)).toBeNull();
});
