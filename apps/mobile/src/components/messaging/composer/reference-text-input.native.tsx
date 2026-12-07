import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";

import type { ReferenceEditorProps } from "./reference-editor-props";
import {
  displayToScalar,
  editorDocument,
  editorDocumentSchema,
  partsFromEditor,
  scalarToDisplay,
} from "@/features/messaging/composer/editor-document";
import { draftIdentity } from "@/features/messaging/references/token-draft";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme";
import {
  createMentionsAddon,
  createNativeEditorDocumentHandle,
  defaultSchema,
  RichTextEditor,
  type RichTextEditorRef,
  withMentionsSchema,
} from "@apollohg/react-native-rich-text-editor";

function createHandle(parts: ReferenceEditorProps["parts"]) {
  return createNativeEditorDocumentHandle({
    initialization: { type: "localJson", json: editorDocument(parts), selection: "end" },
    schema: withMentionsSchema(defaultSchema),
  });
}

export function ReferenceTextInput({
  parts,
  label,
  placeholder,
  editable,
  caretRequest,
  className,
  onChange,
  onCaret,
}: ReferenceEditorProps) {
  const { colors } = useTheme();
  const [handle, setHandle] = useState(() => createHandle(parts));
  const [revision, setRevision] = useState<string>();
  const editor = useRef<RichTextEditorRef>(null);
  const identity = useRef(draftIdentity(parts));
  const appliedCaret = useRef(0);
  useEffect(() => () => handle.destroy(), [handle]);

  useLayoutEffect(() => {
    // Fast Refresh and Strict Mode run the cleanup above and keep this state, so the handle can be
    // destroyed while the editor stays: replace it before the screen paints.
    if (handle.isDestroyed) {
      identity.current = draftIdentity(parts);
      // oxlint-disable-next-line react/set-state-in-effect -- The native editor destroyed its document; only a new handle can sync with it again.
      setHandle(createHandle(parts));
      return;
    }
    const nextIdentity = draftIdentity(parts);
    const move = caretRequest && caretRequest.id > appliedCaret.current;
    if (nextIdentity === identity.current && !move) return;
    const bridge = handle.bridge;
    if (nextIdentity !== identity.current) {
      bridge.replaceDocument({ setJson: editorDocument(parts), history: "undoableBoundary" });
      identity.current = nextIdentity;
    }
    const documentRevision = bridge.getState().documentRevision;
    if (move) {
      const offset = displayToScalar(parts, caretRequest.caret);
      bridge.setSelection({
        baseDocumentRevision: documentRevision,
        selection: {
          type: "text",
          anchor: { offset, kind: "scalar", affinity: "after" },
          head: { offset, kind: "scalar", affinity: "after" },
        },
      });
      appliedCaret.current = caretRequest.id;
      editor.current?.focus();
    }
    setRevision(documentRevision);
  }, [parts, caretRequest, handle]);

  return (
    <View className={cn("min-h-11 overflow-hidden rounded-2xl", className)}>
      <RichTextEditor
        ref={editor}
        documentHandle={handle}
        documentRevision={revision}
        accessibilityLabel={label}
        placeholder={placeholder}
        editable={editable}
        showToolbar={false}
        pasteMode="plainText"
        heightBehavior="autoGrow"
        style={{ minHeight: 44, maxHeight: 160 }}
        theme={{
          // The web composer's input insets its text 12pt from the sides and centres one line.
          content: { paddingHorizontal: 12, paddingVertical: 11, backgroundColor: colors.card },
          text: { color: colors.foreground, fontSize: 15 },
          placeholder: { color: colors["muted-foreground"] },
        }}
        addons={[
          createMentionsAddon({
            theme: {
              node: {
                color: colors.primary,
                backgroundColor: colors.secondary,
                borderRadius: 4,
              },
            },
          }),
        ]}
        onContentChangeJSON={(document) => {
          const next = partsFromEditor(editorDocumentSchema.parse(document));
          identity.current = draftIdentity(next);
          onChange(next);
        }}
        onSelectionChange={(selection) => {
          if (selection.type !== "text" || selection.headScalar === undefined) {
            onCaret(-1);
            return;
          }
          onCaret(
            selection.anchorScalar === selection.headScalar
              ? scalarToDisplay(
                  partsFromEditor(editorDocumentSchema.parse(handle.bridge.getDocumentJson())),
                  selection.headScalar,
                )
              : -1,
          );
        }}
      />
    </View>
  );
}
