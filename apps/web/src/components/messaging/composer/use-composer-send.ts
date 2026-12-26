import { useEffect, useRef, type MouseEvent, type PointerEvent, type RefObject } from "react";

import { useComposerDrafts } from "./composer-draft-context";

export const messageMaxLength = 20000;

export function canSendMessage(text: string, hasAttachments: boolean, original?: string) {
  const body = text.trim();
  return (!!body || hasAttachments) && body !== original && text.length <= messageMaxLength;
}

/** Owns the IME and soft-keyboard boundary before a draft is captured for sending. */
export function useComposerSend({
  draftKey,
  original,
  hasAttachments,
  canSend,
  pending,
  phone,
  anchor,
  onSend,
  onSent,
}: {
  draftKey: string;
  original?: string;
  hasAttachments: boolean;
  canSend: boolean;
  pending: boolean;
  phone: boolean;
  anchor: RefObject<HTMLDivElement | null>;
  onSend: (body: string, onSuccess: () => void) => void;
  onSent: () => void;
}) {
  const { drafts } = useComposerDrafts();
  if (!drafts) throw new Error("Composer requires ComposerDraftProvider");
  const composingRef = useRef(false);
  const finishingInput = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(finishingInput.current);
      finishingInput.current = undefined;
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Switching drafts must cancel a deferred send.
    [draftKey],
  );
  const submit = () => {
    const blocked = !canSend || pending || finishingInput.current !== undefined;
    if (blocked || (composingRef.current && !phone)) return;
    const send = () => {
      finishingInput.current = undefined;
      const sent = drafts.capture(draftKey);
      if (!canSendMessage(sent.text ?? "", hasAttachments, original)) return;
      const body = sent.text?.trim() ?? "";
      // A blurred editor can still receive an IME commit through its retained selection.
      const selection = window.getSelection();
      if (phone && selection?.anchorNode && anchor.current?.contains(selection.anchorNode))
        selection.removeAllRanges();
      onSend(body, () => {
        if (drafts.clear(draftKey, sent) && !phone) onSent();
      });
    };
    const active = document.activeElement;
    if (phone && active instanceof HTMLElement && anchor.current?.contains(active)) {
      // Keyboard dictation has no stop API. Capture only after its final input commit.
      active.blur();
      finishingInput.current = setTimeout(send, 0);
    } else send();
  };
  return {
    composingRef,
    submit,
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (
        !phone &&
        event.pointerType === "touch" &&
        anchor.current?.contains(document.activeElement)
      )
        event.preventDefault();
    },
    onMouseDown: (event: MouseEvent<HTMLButtonElement>) => {
      // Do not cancel WebKit's touch-generated click while ending phone input.
      if (phone && anchor.current?.contains(document.activeElement)) event.preventDefault();
    },
  };
}
