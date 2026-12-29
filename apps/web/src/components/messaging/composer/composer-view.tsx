import { referenceQuery, type ReferenceQuery } from "@substrate/contracts/messaging/references";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";

import type { WorkspaceReference } from "../references/entity-reference";
import { ReferenceEditor, type ReferenceEditorHandle } from "../references/reference-editor";
import {
  ReferencePickerLink,
  type ReferencePickerHandle,
} from "../references/reference-picker-context";
import { useComposerDrafts } from "./composer-draft-context";
import { composerSendKey } from "./composer-send-key";
import { EmojiPicker } from "./emoji/emoji-picker";
import { canSendMessage, messageMaxLength, useComposerSend } from "./use-composer-send";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { useWorkspaceDockObstacle } from "@/components/layout/workspace/workspace-dock-context";
import { ReferencePicker } from "@/components/references/reference-picker";
import { Button } from "@/components/ui/button";
import { ControlTarget } from "@/components/ui/control-target";
import { Field } from "@/components/ui/field";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useCoarsePointer, usePhone } from "@/hooks/media/use-media-query";
import { cn } from "cn";
import { Send } from "lucide-react";

const emptyReferences: WorkspaceReference[] = [];

const composerFormats = new Map([
  ["b", "**"],
  ["i", "_"],
  ["e", "`"],
]);

function composerFormat(event: KeyboardEvent) {
  if (event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
  return composerFormats.get(event.key.toLowerCase());
}

function handlePickerKey(
  event: KeyboardEvent,
  activeReference: ReferenceQuery,
  picker: ReferencePickerHandle | null,
  dismiss: () => void,
) {
  if (event.key === "Tab" && (activeReference.trigger === "#" || !event.shiftKey)) {
    event.preventDefault();
    picker?.cycle(event.shiftKey ? -1 : 1);
    return true;
  }
  if (event.shiftKey) return false;
  if (event.key === "Escape") {
    event.preventDefault();
    dismiss();
    return true;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    picker?.move(event.key === "ArrowDown" ? 1 : -1);
    return true;
  }
  if (event.key === "Enter") {
    if (picker?.choose() !== false) {
      event.preventDefault();
      return true;
    }
    dismiss();
  }
  return false;
}

export function Composer({
  onSend,
  pending = false,
  error,
  label,
  draftKey,
  conversationId,
  threadId,
  attachmentControls,
  attachmentDrafts,
  recordingControls,
  onPasteFiles,
  hasAttachments = false,
  attachmentsReady = true,
  edit,
}: {
  edit?: { original: string; onCancel: () => void };
  onSend: (body: string, onSuccess: () => void) => void;
  pending?: boolean;
  error?: Error | null;
  label: string;
  draftKey: string;
  conversationId: string;
  threadId?: string;
  attachmentControls?: ReactNode;
  attachmentDrafts?: ReactNode;
  recordingControls?: ReactNode;
  onPasteFiles?: (files: File[]) => void;
  hasAttachments?: boolean;
  attachmentsReady?: boolean;
}) {
  const dockObstacle = useWorkspaceDockObstacle();
  const phone = usePhone();
  const anchor = useRef<HTMLDivElement>(null);
  const draftEditor = useComposerEditor(draftKey, !!edit, pending);
  const { draft, resolvedReferences, editor, insert, requestFocus } = draftEditor;
  const canSend = attachmentsReady && canSendMessage(draft, hasAttachments, edit?.original);
  const { submit, composingRef, onPointerDown, onMouseDown } = useComposerSend({
    draftKey,
    original: edit?.original,
    hasAttachments,
    canSend,
    pending,
    phone,
    anchor,
    onSend,
    onSent: () => requestFocus({ caret: 0 }),
  });
  const recording = !!recordingControls;
  const hiddenWhileRecording = { inert: recording, "aria-hidden": recording || undefined };
  const coarsePointer = useCoarsePointer();
  const references = useReferencePicker(draftEditor, composingRef, recording);

  const handleKeyDown = (event: KeyboardEvent) => {
    if (recording) {
      event.preventDefault();
      return;
    }
    if (event.isComposing || composingRef.current) return;
    if (references.handleKey(event)) return;
    if (event.key === "Escape" && edit) {
      event.preventDefault();
      if (!pending) edit.onCancel();
      return;
    }
    const format = composerFormat(event);
    if (format) {
      event.preventDefault();
      insert(format, format);
      return;
    }
    // A soft keyboard has no Shift key, so Return inserts a new line on touch devices.
    if (composerSendKey(event, coarsePointer)) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form
      ref={edit ? undefined : dockObstacle}
      className={cn("@container relative w-full p-3 pt-1", edit && "px-0 pb-1")}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field>
        <Popover open={references.open} onOpenChange={references.setOpen}>
          <div className={cn("w-full rounded-lg", hasAttachments && "shadow-floating")}>
            <InputGroup variant="composer" addonAlign="block-end">
              <PopoverAnchor asChild>
                <div
                  ref={anchor}
                  hidden={recording}
                  {...hiddenWhileRecording}
                  data-slot="input-group-control"
                  className="relative w-full min-w-0"
                  onCompositionStart={() => {
                    composingRef.current = true;
                  }}
                  onCompositionEnd={() => {
                    composingRef.current = false;
                  }}
                >
                  {!draft && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-3 top-2 truncate text-base text-muted-foreground md:text-sm"
                    >
                      {label}
                    </span>
                  )}
                  <ReferenceEditor
                    ref={editor}
                    label={label}
                    value={draft}
                    references={resolvedReferences}
                    // Allow the next draft while sending. Edits stay locked until saved.
                    disabled={recording || (pending && !!edit)}
                    onPasteFiles={pending ? undefined : onPasteFiles}
                    {...references.editorProps}
                    onKeyDown={handleKeyDown}
                  />
                </div>
              </PopoverAnchor>
              {references.active && (
                <PopoverContent
                  variant="reference"
                  width="content"
                  aria-label="Workspace references"
                  side="top"
                  align="start"
                  sideOffset={8}
                  collisionPadding={12}
                  onOpenAutoFocus={(event) => event.preventDefault()}
                  onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    if (document.activeElement === document.body)
                      editor.current?.focusAt(references.caret);
                  }}
                  onEscapeKeyDown={(event) => {
                    event.preventDefault();
                    references.link.onDismiss();
                  }}
                  onInteractOutside={(event) => {
                    if (event.target instanceof Node && anchor.current?.contains(event.target))
                      event.preventDefault();
                  }}
                >
                  <div className="flex max-h-(--radix-popover-content-available-height) min-h-0 w-112 max-w-(--radix-popover-content-available-width) flex-col">
                    <ReferencePickerLink value={references.link}>
                      <ReferencePicker
                        conversationId={conversationId}
                        threadId={threadId}
                        activeReference={references.active}
                        onInsert={references.insert}
                      />
                    </ReferencePickerLink>
                  </div>
                </PopoverContent>
              )}
              {recordingControls && <InputGroupAddon>{recordingControls}</InputGroupAddon>}
              <div className={recording ? "hidden" : "contents"} {...hiddenWhileRecording}>
                {attachmentDrafts}
                <div className="flex w-full items-center px-2.5 py-1 text-sm font-medium text-muted-foreground">
                  <ControlTarget asChild mode="coarse-square">
                    <div className="-ml-1 flex w-full min-w-0 flex-wrap items-center gap-0.5">
                      {phone && attachmentControls}
                      <EmojiPicker onSelect={(emoji) => insert(emoji)} disabled={pending} />
                      {!phone && attachmentControls}
                      <SendActions
                        length={draft.length}
                        onCancel={edit?.onCancel}
                        pending={pending}
                        canSend={canSend}
                        onPointerDown={onPointerDown}
                        onMouseDown={onMouseDown}
                      />
                    </div>
                  </ControlTarget>
                </div>
              </div>
            </InputGroup>
          </div>
        </Popover>
        {error && (
          <FormMessage
            error={error}
            errorDescription={
              edit
                ? "Your message couldn’t be updated. Try again."
                : "Your message couldn’t be sent. Try sending it again."
            }
          />
        )}
      </Field>
    </form>
  );
}

function useComposerEditor(draftKey: string, edit: boolean, pending: boolean) {
  const { drafts, references: draftReferences, focus: draftFocus } = useComposerDrafts();
  if (!drafts || !draftReferences) throw new Error("Composer requires ComposerDraftProvider");

  const subscribe = (listener: () => void) => drafts.subscribe(draftKey, listener);
  const draft = useSyncExternalStore(subscribe, () => drafts.get(draftKey) ?? "");
  // Insertion and revocation update labels before notifying this draft's subscribers.
  const resolvedReferences = useSyncExternalStore(
    subscribe,
    () => draftReferences.get(draftKey) ?? emptyReferences,
  );
  const setDraft = (value: string) => drafts.set(draftKey, value);
  const rememberReference = (reference: WorkspaceReference) => {
    draftReferences.set(draftKey, [
      ...resolvedReferences.filter(
        (item) => item.id !== reference.id || item.kind !== reference.kind,
      ),
      reference,
    ]);
  };
  const [focusRequest, requestFocus] = useState<{ caret: number } | null>(() =>
    edit ? { caret: draft.length } : null,
  );
  const appliedFocus = useRef<{ caret: number } | null>(null);
  const editor = useRef<ReferenceEditorHandle>(null);
  const selection = useRef<{ start: number; end: number } | null>(null);

  useEffect(() => {
    const caret = draftFocus?.get(draftKey);
    if (caret === undefined) return;
    // Tiptap attaches its view after the composer mounts. Focus the attached editor,
    // and keep the request if this intermediate composer unmounts during navigation.
    const frame = requestAnimationFrame(() => {
      editor.current?.focusAt(Math.min(caret, draft.length));
      draftFocus?.delete(draftKey);
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, draftFocus, draftKey]);

  useLayoutEffect(() => {
    if (!selection.current) return;
    editor.current?.focusRange(selection.current.start, selection.current.end);
    selection.current = null;
  });

  useEffect(() => {
    if (!focusRequest || appliedFocus.current === focusRequest || pending) return;
    editor.current?.focusAt(focusRequest.caret);
    appliedFocus.current = focusRequest;
  }, [focusRequest, pending]);

  const insert = (prefix: string, suffix = "") => {
    const { start, end } = editor.current?.getSelection() ?? {
      start: draft.length,
      end: draft.length,
    };
    selection.current = {
      start: start + prefix.length,
      end: suffix ? end + prefix.length : start + prefix.length,
    };
    setDraft(draft.slice(0, start) + prefix + draft.slice(start, end) + suffix + draft.slice(end));
  };
  return { draft, setDraft, resolvedReferences, rememberReference, editor, insert, requestFocus };
}

function useReferencePicker(
  { draft, setDraft, rememberReference, requestFocus }: ReturnType<typeof useComposerEditor>,
  composing: RefObject<boolean>,
  recording: boolean,
) {
  const [open, setOpen] = useState(false);
  const dismissedAt = useRef<number>(undefined);
  const listId = useId();
  const handle = useRef<ReferencePickerHandle>(null);
  const [activeOptionId, setActiveOptionId] = useState<string>();
  const [caret, setCaret] = useState(draft.length);
  const active = open && !recording ? referenceQuery(draft, caret) : undefined;

  const onDismiss = () => {
    if (active) dismissedAt.current = active.start;
    setOpen(false);
  };
  const insert = (token: string, reference: WorkspaceReference) => {
    if (!active) return;
    rememberReference(reference);
    const nextCaret = active.start + token.length + 1;
    requestFocus({ caret: nextCaret });
    setCaret(nextCaret);
    setDraft(draft.slice(0, active.start) + token + " " + draft.slice(active.end));
    setOpen(false);
  };
  return {
    open,
    setOpen,
    active,
    caret,
    insert,
    link: { listId, handle, onActiveOptionChange: setActiveOptionId, onDismiss },
    handleKey(event: KeyboardEvent) {
      const modified = event.altKey || event.ctrlKey || event.metaKey;
      if (!active || modified) return false;
      return handlePickerKey(event, active, handle.current, onDismiss);
    },
    editorProps: {
      listId: active ? listId : undefined,
      activeOptionId: active ? activeOptionId : undefined,
      onChange(value: string, position: number) {
        if (recording) return;
        setDraft(value);
        setCaret(position);
        const next = referenceQuery(value, position);
        const dismissed = next?.start === dismissedAt.current;
        if (!dismissed) dismissedAt.current = undefined;
        if (!composing.current) setOpen(!!next && !dismissed);
      },
      onSelectionChange(position: number) {
        setCaret(position);
        if (!referenceQuery(draft, position)) setOpen(false);
      },
    },
  };
}

function SendActions({
  length,
  onCancel,
  pending,
  canSend,
  onPointerDown,
  onMouseDown,
}: { length: number; onCancel?: () => void; pending: boolean; canSend: boolean } & Pick<
  ReturnType<typeof useComposerSend>,
  "onPointerDown" | "onMouseDown"
>) {
  const limitId = useId();
  const overBy = length - messageMaxLength;
  const nearLimit = overBy > -1000;
  return (
    <span
      className={cn(
        "ml-auto min-w-0 items-center gap-3 pl-2",
        nearLimit ? "contents @lg:flex" : "flex",
      )}
    >
      {nearLimit && (
        <span
          id={limitId}
          aria-live="polite"
          className={cn(
            "order-last w-full pt-1 text-xs font-normal tabular-nums @lg:order-none @lg:w-auto @lg:truncate @lg:pt-0",
            overBy > 0 ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {overBy > 0
            ? `Remove ${overBy.toLocaleString("en-US")} ${overBy === 1 ? "character" : "characters"} to send`
            : `${(messageMaxLength - length).toLocaleString("en-US")} characters left`}
        </span>
      )}
      {onCancel && (
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      )}
      <span className={cn("grid min-w-16 shrink-0 grid-cols-1", nearLimit && "ml-auto @lg:ml-0")}>
        <PendingButton
          type="submit"
          size="sm"
          aria-describedby={nearLimit ? limitId : undefined}
          disabled={!canSend}
          pending={pending}
          onPointerDown={onPointerDown}
          onMouseDown={onMouseDown}
        >
          <Send aria-hidden="true" />
          {onCancel ? "Save" : "Send"}
        </PendingButton>
      </span>
    </span>
  );
}
