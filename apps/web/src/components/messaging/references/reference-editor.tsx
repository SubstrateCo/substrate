import { useImperativeHandle, useLayoutEffect, type Ref } from "react";

import { codeFenceInput } from "./code-fence-input";
import {
  referenceDocument,
  referenceDraftText,
  referenceEditorPosition,
  referenceSlice,
} from "./reference-editor-document";
import { pastedFiles } from "@/components/attachments/pasted-files";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { ReferencesContext } from "@/components/messaging/references/references-context";
import { WorkspaceReferenceNode } from "@/components/messaging/references/workspace-reference-node";
import { referenceKey } from "@/lib/messaging/reference-token";
import { closeHistory } from "@tiptap/pm/history";
import { Selection, TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";

const extensions = [
  StarterKit.configure({
    bold: false,
    italic: false,
    strike: false,
    code: false,
    underline: false,
    link: false,
    heading: false,
    blockquote: false,
    codeBlock: {
      HTMLAttributes: {
        // A ProseMirror node cannot render the CodeBlock primitive; these classes match it.
        class:
          "my-1 rounded-lg bg-inset px-2.5 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap",
      },
    },
    bulletList: false,
    orderedList: false,
    listItem: false,
    listKeymap: false,
    horizontalRule: false,
    trailingNode: false,
  }),
  WorkspaceReferenceNode,
];

export type ReferenceEditorHandle = {
  focusAt: (caret: number) => void;
  focusRange: (start: number, end: number) => void;
  getSelection: () => { start: number; end: number };
  insertDictation: (
    original: string,
    selection: { start: number; end: number },
    text: string,
  ) => boolean;
};

export function ReferenceEditor({
  ref,
  value,
  references,
  label,
  onChange,
  onSelectionChange,
  onKeyDown,
  onPasteFiles,
  disabled = false,
  listId,
  activeOptionId,
}: {
  ref?: Ref<ReferenceEditorHandle>;
  value: string;
  references: WorkspaceReference[];
  label: string;
  onChange: (value: string, caret: number) => void;
  onSelectionChange: (caret: number) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onPasteFiles?: (files: File[]) => void;
  disabled?: boolean;
  listId?: string;
  activeOptionId?: string;
}) {
  const editor = useEditor({
    extensions,
    editable: !disabled,
    content: referenceDocument(value),
    enableInputRules: false,
    enablePasteRules: false,
    editorProps: {
      attributes: {
        role: "textbox",
        "data-slot": "input-group-control",
        "aria-label": label,
        "aria-multiline": "true",
        "aria-autocomplete": "list",
        enterkeyhint: "enter",
        autocapitalize: "sentences",
        class:
          "min-h-8 max-h-[25dvh] overflow-y-auto px-3 py-1 text-base whitespace-pre-wrap wrap-anywhere outline-none md:text-sm [&_p]:m-0",
      },
      handleDOMEvents: {
        keydown: (_view, event) => {
          if (event.key !== "Escape") return false;
          // Composer popups and edits own Escape; otherwise let the enclosing pane handle it.
          onKeyDown(event);
          return true;
        },
        beforeinput: (view, event) => {
          // Skip ProseMirror's blur-and-retry fallback for ordinary Android text edits.
          if (event.inputType === "deleteContentBackward" && /Android/i.test(navigator.userAgent)) {
            const { empty, $from } = view.state.selection;
            const before = $from.nodeBefore;
            return !empty || !before || before.isText;
          }
          // Mobile keyboards can deliver images through beforeinput without a paste event.
          if (!view.editable || !onPasteFiles || !event.cancelable) return false;
          if (event.inputType !== "insertFromPaste" || !event.dataTransfer) return false;
          const files = pastedFiles({
            files: event.dataTransfer.files,
            items: event.dataTransfer.items,
            text: event.dataTransfer.getData("text/plain"),
          });
          if (!files.length) return false;
          event.preventDefault();
          onPasteFiles(files);
          return true;
        },
      },
      handleTextInput: (view, from, to, text) => {
        const tr = codeFenceInput(view.state, from, to, text);
        if (tr) view.dispatch(tr.scrollIntoView());
        return !!tr;
      },
      handleKeyDown: (view, event) => {
        const inCode = view.state.selection.$from.parent.type.spec.code;
        const modified = event.ctrlKey || event.metaKey || event.altKey;
        if (inCode && event.key === "Enter" && !modified) {
          // Enter adds a line inside code. Three Enters or Arrow Down leave the block,
          // and Ctrl+Enter sends.
          if (!event.shiftKey || event.isComposing) return false;
          view.dispatch(view.state.tr.insertText("\n").scrollIntoView());
          return true;
        }
        onKeyDown(event);
        const ctrlOnly = event.ctrlKey && !event.altKey && !event.isComposing;
        const boundaryKey = event.key === "Home" || event.key === "End";
        if (!event.defaultPrevented && ctrlOnly && boundaryKey) {
          // Native Home selection can be mistaken for a browser reset just after focus.
          const { doc, selection, tr } = view.state;
          const target = event.key === "Home" ? Selection.atStart(doc) : Selection.atEnd(doc);
          view.dispatch(
            tr
              .setSelection(
                event.shiftKey ? TextSelection.create(doc, selection.anchor, target.head) : target,
              )
              .scrollIntoView(),
          );
          return true;
        }
        return event.defaultPrevented;
      },
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData("text/plain") ?? "";
        const files =
          onPasteFiles && event.clipboardData
            ? pastedFiles({
                files: event.clipboardData.files,
                items: event.clipboardData.items,
                text,
              })
            : [];
        if (files.length) {
          event.preventDefault();
          onPasteFiles?.(files);
          return true;
        }
        if (!text) return false;
        event.preventDefault();
        const { schema, selection, tr } = view.state;
        // Inside code, pasted lines stay in the block as plain text.
        if (selection.$from.sameParent(selection.$to) && selection.$from.parent.type.spec.code)
          tr.insertText(text.replace(/\r\n?/g, "\n"));
        // An open slice joins the first and last pasted lines to the text around the caret.
        // Closed paragraphs would split the current line where the caret is.
        else tr.replaceSelection(referenceSlice(schema, text));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      onChange(
        referenceDraftText(current.state.doc),
        referenceDraftText(current.state.doc, current.state.selection.from).length,
      );
    },
    onSelectionUpdate: ({ editor: current }) => {
      onSelectionChange(referenceDraftText(current.state.doc, current.state.selection.from).length);
    },
  });

  useLayoutEffect(() => {
    if (referenceDraftText(editor.state.doc) !== value) {
      editor.view.dispatch(closeHistory(editor.state.tr));
      editor.commands.setContent(referenceDocument(value), { emitUpdate: false });
      editor.view.dispatch(closeHistory(editor.state.tr));
    }
  }, [editor, value]);

  useLayoutEffect(() => {
    editor.setEditable(!disabled, false);
  }, [editor, disabled]);

  useLayoutEffect(() => {
    const element = editor.view.dom;
    if (listId) element.setAttribute("aria-controls", listId);
    else element.removeAttribute("aria-controls");
    if (activeOptionId) element.setAttribute("aria-activedescendant", activeOptionId);
    else element.removeAttribute("aria-activedescendant");
  }, [editor, listId, activeOptionId]);

  const referencesByKey = new Map(
    references.map((item) => [referenceKey(item.kind, item.id), item] as const),
  );

  useImperativeHandle(
    ref,
    () => ({
      insertDictation: (original, selection, text) => {
        if (
          !editor.isEditable ||
          referenceDraftText(editor.state.doc) !== original ||
          original.length - (selection.end - selection.start) + text.length > 20000
        )
          return false;
        const from = referenceEditorPosition(editor.state.doc, selection.start);
        const to = referenceEditorPosition(editor.state.doc, selection.end);
        editor.view.dispatch(
          closeHistory(editor.state.tr)
            .replaceRange(from, to, referenceSlice(editor.state.schema, text))
            .scrollIntoView(),
        );
        editor.view.dispatch(closeHistory(editor.state.tr));
        editor.view.focus();
        return true;
      },
      getSelection: () => ({
        start: referenceDraftText(editor.state.doc, editor.state.selection.from).length,
        end: referenceDraftText(editor.state.doc, editor.state.selection.to).length,
      }),
      focusRange: (start, end) => {
        editor.commands.setTextSelection({
          from: referenceEditorPosition(editor.state.doc, start),
          to: referenceEditorPosition(editor.state.doc, end),
        });
        editor.view.focus();
      },
      focusAt: (caret) => {
        editor.commands.setTextSelection(referenceEditorPosition(editor.state.doc, caret));
        editor.view.focus();
      },
    }),
    [editor],
  );

  return (
    <ReferencesContext value={referencesByKey}>
      <EditorContent editor={editor} />
    </ReferencesContext>
  );
}
