import { referenceQuery, type ReferenceQuery } from "@substrate/contracts/messaging/references";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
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

const composerFormats = new Map<string, readonly [string, string]>([
  ["b", ["**", "**"]],
  ["i", ["_", "_"]],
  ["e", ["`", "`"]],
]);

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
  const { drafts, references: draftReferences, focus: draftFocus } = useComposerDrafts();
  const dockObstacle = useWorkspaceDockObstacle();
  if (!drafts || !draftReferences) throw new Error("Composer requires ComposerDraftProvider");

  const subscribe = (listener: () => void) => drafts.subscribe(draftKey, listener);
  const draft = useSyncExternalStore(subscribe, () => drafts.get(draftKey) ?? "");
  // Insertion and revocation update labels before notifying this draft's subscribers.
  const resolvedReferences = useSyncExternalStore(
    subscribe,
    () => draftReferences.get(draftKey) ?? emptyReferences,
  );
  const setDraft = (value: string) => drafts.set(draftKey, value);

  const [focusRequest, requestFocus] = useState<{ caret: number } | null>(() =>
    edit ? { caret: draft.length } : null,
  );
  const appliedFocus = useRef<{ caret: number } | null>(null);
  const editor = useRef<ReferenceEditorHandle>(null);
  const selection = useRef<{ start: number; end: number } | null>(null);
  const anchor = useRef<HTMLDivElement>(null);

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

  const coarsePointer = useCoarsePointer();
  const phone = usePhone();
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

  const [references, setReferences] = useState(false);
  const dismissedAt = useRef<number>(undefined);
  const pickerListId = useId();
  const picker = useRef<ReferencePickerHandle>(null);
  const [activeOptionId, setActiveOptionId] = useState<string>();
  const [caret, setCaret] = useState(draft.length);
  const limitId = useId();
  const activeReference = referenceQuery(draft, caret);
  const pickerOpen = !recordingControls && references && !!activeReference;
  const overBy = draft.length - messageMaxLength;
  const nearLimit = overBy > -1000;

  const dismissReferences = () => {
    if (activeReference) dismissedAt.current = activeReference.start;
    setReferences(false);
  };

  const insertReference = (token: string, reference: WorkspaceReference) => {
    if (!activeReference) return;
    draftReferences.set(draftKey, [
      ...resolvedReferences.filter(
        (item) => item.id !== reference.id || item.kind !== reference.kind,
      ),
      reference,
    ]);
    const nextCaret = activeReference.start + token.length + 1;
    requestFocus({ caret: nextCaret });
    setCaret(nextCaret);
    setDraft(
      draft.slice(0, activeReference.start) + token + " " + draft.slice(activeReference.end),
    );
    setReferences(false);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (recordingControls) {
      event.preventDefault();
      return;
    }
    if (event.isComposing || composingRef.current) return;
    const modified = event.altKey || event.ctrlKey || event.metaKey;
    if (
      pickerOpen &&
      !modified &&
      handlePickerKey(event, activeReference, picker.current, dismissReferences)
    )
      return;
    if (event.key === "Escape" && edit) {
      event.preventDefault();
      if (!pending) edit.onCancel();
      return;
    }
    const format =
      (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
        ? composerFormats.get(event.key.toLowerCase())
        : undefined;
    if (format) {
      event.preventDefault();
      insert(format[0], format[1]);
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
        <Popover open={references} onOpenChange={setReferences}>
          <div className={cn("w-full rounded-lg", hasAttachments && "shadow-floating")}>
            <InputGroup variant="composer" addonAlign="block-end">
              <PopoverAnchor asChild>
                <div
                  ref={anchor}
                  hidden={!!recordingControls}
                  inert={!!recordingControls}
                  aria-hidden={recordingControls ? true : undefined}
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
                    disabled={!!recordingControls || (pending && !!edit)}
                    onPasteFiles={pending ? undefined : onPasteFiles}
                    listId={pickerOpen ? pickerListId : undefined}
                    activeOptionId={pickerOpen ? activeOptionId : undefined}
                    onChange={(value, position) => {
                      if (recordingControls) return;
                      setDraft(value);
                      setCaret(position);
                      const next = referenceQuery(value, position);
                      const dismissed = next?.start === dismissedAt.current;
                      if (!dismissed) dismissedAt.current = undefined;
                      if (!composingRef.current) setReferences(!!next && !dismissed);
                    }}
                    onSelectionChange={(position) => {
                      setCaret(position);
                      if (!referenceQuery(draft, position)) setReferences(false);
                    }}
                    onKeyDown={handleKeyDown}
                  />
                </div>
              </PopoverAnchor>
              {pickerOpen && (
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
                    if (document.activeElement === document.body) editor.current?.focusAt(caret);
                  }}
                  onEscapeKeyDown={(event) => {
                    event.preventDefault();
                    dismissReferences();
                  }}
                  onInteractOutside={(event) => {
                    if (event.target instanceof Node && anchor.current?.contains(event.target))
                      event.preventDefault();
                  }}
                >
                  <div className="flex max-h-(--radix-popover-content-available-height) min-h-0 w-112 max-w-(--radix-popover-content-available-width) flex-col">
                    <ReferencePickerLink
                      value={{
                        listId: pickerListId,
                        handle: picker,
                        onActiveOptionChange: setActiveOptionId,
                        onDismiss: dismissReferences,
                      }}
                    >
                      <ReferencePicker
                        conversationId={conversationId}
                        threadId={threadId}
                        activeReference={activeReference}
                        onInsert={insertReference}
                      />
                    </ReferencePickerLink>
                  </div>
                </PopoverContent>
              )}
              {recordingControls && <InputGroupAddon>{recordingControls}</InputGroupAddon>}
              <div
                className={recordingControls ? "hidden" : "contents"}
                inert={!!recordingControls}
                aria-hidden={recordingControls ? true : undefined}
              >
                {attachmentDrafts}
                <div className="flex w-full items-center px-2.5 py-1 text-sm font-medium text-muted-foreground">
                  <ControlTarget asChild mode="coarse-square">
                    <div className="-ml-1 flex w-full min-w-0 flex-wrap items-center gap-0.5">
                      {phone && attachmentControls}
                      <EmojiPicker onSelect={(emoji) => insert(emoji)} disabled={pending} />
                      {!phone && attachmentControls}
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
                              : `${(messageMaxLength - draft.length).toLocaleString("en-US")} characters left`}
                          </span>
                        )}
                        {edit && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            onClick={edit.onCancel}
                          >
                            Cancel
                          </Button>
                        )}
                        <span
                          className={cn(
                            "grid min-w-16 shrink-0 grid-cols-1",
                            nearLimit && "ml-auto @lg:ml-0",
                          )}
                        >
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
                            {edit ? "Save" : "Send"}
                          </PendingButton>
                        </span>
                      </span>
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
