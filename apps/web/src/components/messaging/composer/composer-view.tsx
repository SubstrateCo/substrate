import { referenceQuery } from "@substrate/contracts/messaging/references";

import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";

import { ReferencePicker } from "../../context/references/reference-picker";
import type { WorkspaceReference } from "../references/entity-reference";
import { ReferenceEditor, type ReferenceEditorHandle } from "../references/reference-editor";
import {
  ReferencePickerLink,
  type ReferencePickerHandle,
} from "../references/reference-picker-context";
import {
  ComposerDrafts,
  ComposerDraftReferences,
  ComposerDraftFocus,
} from "./composer-draft-context";
import { composerSendKey } from "./composer-send-key";
import { EmojiPicker } from "./emoji/emoji-picker";
import { DictationControl } from "@/components/dictation/dictation-control";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { useWorkspaceDockObstacle } from "@/components/layout/workspace-dock-context";
import { Button } from "@/components/ui/button";
import { ControlTarget } from "@/components/ui/control-target";
import { Field } from "@/components/ui/field";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useMinWidth } from "@/hooks/use-min-width";
import { cn } from "cn";
import { Send } from "lucide-react";

const messageMaxLength = 20000;
const emptyReferences: WorkspaceReference[] = [];

const composerFormats = [
  { key: "b", prefix: "**", suffix: "**" },
  { key: "i", prefix: "_", suffix: "_" },
  { key: "e", prefix: "`", suffix: "`" },
];

export function Composer({
  onSend,
  pending = false,
  error,
  label,
  draftKey,
  conversationId,
  attachmentControls,
  dictation = false,
  attachmentDrafts,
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
  attachmentControls?: ReactNode;
  dictation?: boolean;
  attachmentDrafts?: ReactNode;
  onPasteFiles?: (files: File[]) => void;
  hasAttachments?: boolean;
  attachmentsReady?: boolean;
}) {
  const drafts = useContext(ComposerDrafts);
  const dockObstacle = useWorkspaceDockObstacle();
  const draftReferences = useContext(ComposerDraftReferences);
  const draftFocus = useContext(ComposerDraftFocus);
  if (!drafts || !draftReferences) throw new Error("Composer requires ComposerDraftProvider");
  const draft = useSyncExternalStore(
    (listener) => drafts.subscribe(draftKey, listener),
    () => drafts.get(draftKey) ?? "",
  );
  const setDraft = (value: string) => drafts.set(draftKey, value);
  const [focusRequest, requestFocus] = useState<{ caret: number } | null>(null);
  const appliedFocus = useRef(focusRequest);
  const [initialFocus] = useState(edit ? draft.length : null);
  const editor = useRef<ReferenceEditorHandle>(null);
  const selection = useRef<{ start: number; end: number } | null>(null);
  const composing = useRef(false);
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
  const finishingInput = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(finishingInput.current);
      finishingInput.current = undefined;
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Switching drafts must cancel a deferred send.
    [draftKey],
  );
  useLayoutEffect(() => {
    if (!selection.current) return;
    editor.current?.focusRange(selection.current.start, selection.current.end);
    selection.current = null;
  });
  useEffect(() => {
    if (initialFocus !== null) editor.current?.focusAt(initialFocus);
  }, [initialFocus]);
  useEffect(() => {
    if (!focusRequest || appliedFocus.current === focusRequest || pending) return;
    editor.current?.focusAt(focusRequest.caret);
    appliedFocus.current = focusRequest;
  }, [focusRequest, pending]);
  const narrow = !useMinWidth("md");
  const coarsePointer = useCoarsePointer();
  const phone = narrow && coarsePointer;
  const canSend =
    (draft.trim() !== "" || hasAttachments) &&
    attachmentsReady &&
    draft.trim() !== edit?.original &&
    draft.length <= messageMaxLength;
  const submit = () => {
    const blocked = !canSend || pending || finishingInput.current !== undefined;
    if (blocked || (composing.current && !phone)) return;
    const send = () => {
      finishingInput.current = undefined;
      const sent = drafts.capture(draftKey);
      const body = sent.text?.trim() ?? "";
      if (
        (!body && !hasAttachments) ||
        body === edit?.original ||
        (sent.text?.length ?? 0) > messageMaxLength
      )
        return;
      // A blurred editor can still receive an IME commit through its retained selection.
      const selection = window.getSelection();
      if (phone && selection?.anchorNode && anchor.current?.contains(selection.anchorNode))
        selection.removeAllRanges();
      onSend(body, () => {
        if (drafts.clear(draftKey, sent) && !phone) requestFocus({ caret: 0 });
      });
    };
    const active = document.activeElement;
    if (phone && active instanceof HTMLElement && anchor.current?.contains(active)) {
      // Keyboard dictation has no stop API. End input and let its final commit reach the draft
      // before capturing it. Keeping focus can restore the sent transcript when dictation stops.
      active.blur();
      finishingInput.current = setTimeout(send, 0);
    } else send();
  };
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
  // Insertion and revocation update labels before notifying this draft's subscribers.
  const resolvedReferences = useSyncExternalStore(
    (listener) => drafts.subscribe(draftKey, listener),
    () => draftReferences.get(draftKey) ?? emptyReferences,
  );
  const anchor = useRef<HTMLDivElement>(null);
  const limitId = useId();
  const activeReference = referenceQuery(draft, caret);
  const pickerOpen = references && !!activeReference;
  const overBy = draft.length - messageMaxLength;
  const nearLimit = overBy > -1000;
  const closeReferences = () => {
    setReferences(false);
  };
  const dismissReferences = () => {
    if (activeReference) dismissedAt.current = activeReference.start;
    closeReferences();
  };
  const insertReference = (token: string, reference: WorkspaceReference) => {
    if (!activeReference) return;
    const nextReferences = [
      ...resolvedReferences.filter(
        (item) => item.id !== reference.id || item.kind !== reference.kind,
      ),
      reference,
    ];
    draftReferences.set(draftKey, nextReferences);
    const nextCaret = activeReference.start + token.length + 1;
    requestFocus({ caret: nextCaret });
    setCaret(nextCaret);
    setDraft(
      draft.slice(0, activeReference.start) + token + " " + draft.slice(activeReference.end),
    );
    closeReferences();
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
                  data-slot="input-group-control"
                  className="relative w-full min-w-0"
                  onCompositionStart={() => {
                    composing.current = true;
                  }}
                  onCompositionEnd={() => {
                    composing.current = false;
                  }}
                >
                  {!draft && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-3 top-1 truncate text-base text-muted-foreground md:text-sm"
                    >
                      {label}
                    </span>
                  )}
                  <ReferenceEditor
                    ref={editor}
                    label={label}
                    value={draft}
                    references={resolvedReferences}
                    // Allow the next draft while sending.
                    // Edits stay locked until the saved message is applied.
                    disabled={pending && !!edit}
                    onPasteFiles={pending ? undefined : onPasteFiles}
                    listId={pickerOpen ? pickerListId : undefined}
                    activeOptionId={pickerOpen ? activeOptionId : undefined}
                    onChange={(value, position) => {
                      setDraft(value);
                      setCaret(position);
                      const next = referenceQuery(value, position);
                      const dismissed = next?.start === dismissedAt.current;
                      if (!dismissed) dismissedAt.current = undefined;
                      if (!composing.current) setReferences(!!next && !dismissed);
                    }}
                    onSelectionChange={(position) => {
                      setCaret(position);
                      if (!referenceQuery(draft, position)) closeReferences();
                    }}
                    onKeyDown={(event) => {
                      if (event.isComposing || composing.current) return;
                      const modified = event.altKey || event.ctrlKey || event.metaKey;
                      if (pickerOpen && !modified) {
                        if (
                          event.key === "Tab" &&
                          (activeReference.trigger === "#" || !event.shiftKey)
                        ) {
                          event.preventDefault();
                          picker.current?.cycle(event.shiftKey ? -1 : 1);
                          return;
                        }
                        if (!event.shiftKey && event.key === "Escape") {
                          event.preventDefault();
                          dismissReferences();
                          return;
                        }
                        if (!event.shiftKey && ["ArrowDown", "ArrowUp"].includes(event.key)) {
                          event.preventDefault();
                          picker.current?.move(event.key === "ArrowDown" ? 1 : -1);
                          return;
                        }
                        if (!event.shiftKey && event.key === "Enter") {
                          if (picker.current?.choose() !== false) {
                            event.preventDefault();
                            return;
                          }
                          dismissReferences();
                        }
                      }
                      if (event.key === "Escape" && edit) {
                        event.preventDefault();
                        if (!pending) edit.onCancel();
                        return;
                      }
                      const shortcut =
                        (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
                          ? composerFormats.find((format) => format.key === event.key.toLowerCase())
                          : undefined;
                      if (shortcut) {
                        event.preventDefault();
                        insert(shortcut.prefix, shortcut.suffix);
                        return;
                      }
                      // A soft keyboard has no Shift key, so Return inserts a new line on touch
                      // devices. The Send button sends there.
                      if (composerSendKey(event, coarsePointer)) {
                        event.preventDefault();
                        submit();
                      }
                    }}
                  />
                </div>
              </PopoverAnchor>
              {pickerOpen && (
                <PopoverContent
                  variant="reference"
                  width="wide"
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
                  <div className="flex max-h-(--radix-popover-content-available-height) min-h-0 min-w-0 flex-col">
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
                        activeReference={activeReference}
                        onInsert={insertReference}
                      />
                    </ReferencePickerLink>
                  </div>
                </PopoverContent>
              )}
              {attachmentDrafts}
              <InputGroupAddon>
                <ControlTarget asChild mode="coarse-square">
                  <div className="-ml-1 flex w-full min-w-0 flex-wrap items-center gap-0.5">
                    {phone && attachmentControls}
                    <EmojiPicker onSelect={(emoji) => insert(emoji)} disabled={pending} />
                    {!phone && attachmentControls}
                    {dictation && (
                      <DictationControl
                        disabled={pending}
                        onCapture={() => {
                          const target = editor.current;
                          const selection = target?.getSelection();
                          const original = draft;
                          return (text) =>
                            Boolean(
                              target &&
                              editor.current === target &&
                              selection &&
                              target.insertDictation(original, selection, text),
                            );
                        }}
                      />
                    )}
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
                          size={coarsePointer ? "lg" : "sm"}
                          aria-describedby={nearLimit ? limitId : undefined}
                          disabled={!canSend}
                          pending={pending}
                          onPointerDown={(event) => {
                            if (
                              !phone &&
                              event.pointerType === "touch" &&
                              anchor.current?.contains(document.activeElement)
                            )
                              event.preventDefault();
                          }}
                          onMouseDown={(event) => {
                            // Let submit end phone input without cancelling WebKit's touch-generated click.
                            if (phone && anchor.current?.contains(document.activeElement))
                              event.preventDefault();
                          }}
                        >
                          <Send aria-hidden="true" />
                          {edit ? "Save" : "Send"}
                        </PendingButton>
                      </span>
                    </span>
                  </div>
                </ControlTarget>
              </InputGroupAddon>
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
