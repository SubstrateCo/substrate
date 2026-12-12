import type { Ref } from "react";

import type { DraftPart } from "@/features/messaging/references/token-draft";

export type AndroidSendInput = {
  preserveFocus: () => void;
  readBody: () => Promise<string>;
};

export type ReferenceEditorProps = {
  androidSendRef?: Ref<AndroidSendInput>;
  onAndroidFocusChange?: (focused: boolean) => void;
  parts: DraftPart[];
  label: string;
  placeholder: string;
  editable: boolean;
  caretRequest?: { id: number; caret: number };
  className?: string;
  onChange: (parts: DraftPart[]) => void;
  onCaret: (caret: number) => void;
};
