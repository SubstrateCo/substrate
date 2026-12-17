import {
  useContext,
  useEffect,
  useRef,
  type RefObject,
  type MouseEvent,
  type PointerEvent,
} from "react";

import { ComposerDrafts } from "./composer-draft-context";

export const messageMaxLength = 20000;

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
  const drafts = useContext(ComposerDrafts);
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
      const body = sent.text?.trim() ?? "";
      if (
        (!body && !hasAttachments) ||
        body === original ||
        (sent.text?.length ?? 0) > messageMaxLength
      )
        return;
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
