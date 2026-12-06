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
import { PendingButton } from "../../feedback/actions/pending-button";
import type { WorkspaceReference } from "../references/entity-reference";
import { ReferenceEditor, type ReferenceEditorHandle } from "../references/reference-editor";
import {
  ReferencePickerLink,
  type ReferencePickerHandle,
} from "../references/reference-picker-context";
import { ComposerDraftReferences, ComposerDrafts } from "./composer-draft-context";
import { EmojiPicker } from "./emoji/emoji-picker";
import { DictationControl } from "@/components/dictation/dictation-control";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "cn";
import { Bold, Code, Italic, Send } from "lucide-react";

const messageMaxLength = 20000;

const composerFormats = [
  { label: "Bold", key: "b", icon: Bold, prefix: "**", suffix: "**" },
  { label: "Italic", key: "i", icon: Italic, prefix: "_", suffix: "_" },
  { label: "Code", key: "e", icon: Code, prefix: "`", suffix: "`" },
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
  submitLabel = "Send",
  errorDescription = "Your message couldn’t be sent. Try sending it again.",
  submitDisabled = false,
  secondaryAction,
  autoFocus = false,
  onCancel,
  className,
}: {
  onCancel?: () => void;
  className?: string;
  onSend: (body: string, onSuccess: () => void) => void;
  pending?: boolean;
  error?: Error | null;
  label: string;
  draftKey: string;
  conversationId: string;
  submitLabel?: string;
  errorDescription?: string;
  submitDisabled?: boolean;
  secondaryAction?: ReactNode;
  autoFocus?: boolean;
  attachmentControls?: ReactNode;
  dictation?: boolean;
  attachmentDrafts?: ReactNode;
  onPasteFiles?: (files: File[]) => void;
  hasAttachments?: boolean;
  attachmentsReady?: boolean;
}) {
  const drafts = useContext(ComposerDrafts);
  if (!drafts) throw new Error("Composer requires ComposerDraftProvider");
  // Subscribed per draft: typing elsewhere, such as in the thread composer, does not render this one.
  const draft = useSyncExternalStore(
    (listener) => drafts.subscribe(draftKey, listener),
    () => drafts.get(draftKey) ?? "",
  );
  const setDraft = (value: string) => drafts.set(draftKey, value);
  const [pendingCaret, setPendingCaret] = useState<number | null>(null);
  const [initialFocus] = useState(autoFocus ? draft.length : null);
  const editor = useRef<ReferenceEditorHandle>(null);
  const selection = useRef<{ start: number; end: number } | null>(null);
  const composing = useRef(false);
  useLayoutEffect(() => {
    if (!selection.current) return;
    editor.current?.focusRange(selection.current.start, selection.current.end);
    selection.current = null;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Restore the selection after the editor applies the new draft.
  }, [draft]);
  useEffect(() => {
    if (initialFocus !== null) editor.current?.focusAt(initialFocus);
  }, [initialFocus]);
  useEffect(() => {
    if (pendingCaret === null || pending) return;
    editor.current?.focusAt(pendingCaret);
    // oxlint-disable-next-line react/set-state-in-effect -- The request is spent only after the editor has the committed draft and is enabled; one extra render clears it.
    setPendingCaret(null);
  }, [pendingCaret, pending]);
  const requestFocus = (caret = 0) => setPendingCaret(caret);
  const canSend =
    (draft.trim() !== "" || hasAttachments) &&
    attachmentsReady &&
    !submitDisabled &&
    draft.length <= messageMaxLength;
  const submit = () => {
    if (!canSend || pending || composing.current) return;
    onSend(draft.trim(), () => {
      drafts.clear(draftKey, draft);
      requestFocus();
    });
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
  // A soft keyboard has no Shift key, so Return must insert a new line on touch devices.
  // The Send button sends there.
  const coarsePointer = useMediaQuery("(pointer: coarse)");
  const pickerListId = useId();
  const picker = useRef<ReferencePickerHandle>(null);
  const [activeOptionId, setActiveOptionId] = useState<string>();
  const [caret, setCaret] = useState(draft.length);
  const draftReferences = useContext(ComposerDraftReferences);
  if (!draftReferences) throw new Error("Composer requires ComposerDraftProvider");
  const [resolvedReferences, setResolvedReferences] = useState(
    () => draftReferences.get(draftKey) ?? [],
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
    setResolvedReferences(nextReferences);
    const nextCaret = activeReference.start + token.length + 1;
    requestFocus(nextCaret);
    setCaret(nextCaret);
    setDraft(
      draft.slice(0, activeReference.start) + token + " " + draft.slice(activeReference.end),
    );
    closeReferences();
  };
  return (
    <form
      className={cn("@container relative w-full p-3 pt-1", className)}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field>
        <Popover open={references} onOpenChange={setReferences}>
          <div className={cn("w-full rounded-lg", hasAttachments && "shadow-floating")}>
            <InputGroup variant="composer" className="overflow-hidden">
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
                    disabled={pending}
                    onPasteFiles={onPasteFiles}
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
                        if (event.key === "Tab") {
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
                      if (event.key === "Escape" && onCancel) {
                        event.preventDefault();
                        onCancel();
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
                      if (event.key === "Enter" && !event.shiftKey && !coarsePointer) {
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
                  className="max-h-(--radix-popover-content-available-height)"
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
                </PopoverContent>
              )}
              {attachmentDrafts}
              <InputGroupAddon align="block-end">
                <div className="-ml-1 flex w-full min-w-0 flex-wrap items-center gap-0.5">
                  {composerFormats.map(({ label, key, icon: Icon, prefix, suffix }) => (
                    <Tooltip key={label}>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          // Phones keep the composer's row for emoji, files, and Send; Markdown still formats.
                          className="max-md:hidden"
                          aria-label={label}
                          aria-keyshortcuts={`Control+${key.toUpperCase()}`}
                          disabled={pending}
                          onClick={() => insert(prefix, suffix)}
                        >
                          <Icon />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {label}
                        <KbdGroup className="max-md:hidden">
                          <Kbd>Ctrl</Kbd>
                          <Kbd>{key.toUpperCase()}</Kbd>
                        </KbdGroup>
                      </TooltipContent>
                    </Tooltip>
                  ))}
                  <EmojiPicker onSelect={(emoji) => insert(emoji)} disabled={pending} />
                  {attachmentControls}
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
                    {secondaryAction}
                    <PendingButton
                      type="submit"
                      size="sm"
                      className={cn("min-w-16", nearLimit && "ml-auto @lg:ml-0")}
                      aria-describedby={nearLimit ? limitId : undefined}
                      disabled={!canSend}
                      pending={pending}
                    >
                      <Send aria-hidden="true" />
                      {submitLabel}
                    </PendingButton>
                  </span>
                </div>
              </InputGroupAddon>
            </InputGroup>
          </div>
        </Popover>
        {error && <FormMessage error={error} errorDescription={errorDescription} />}
      </Field>
    </form>
  );
}
