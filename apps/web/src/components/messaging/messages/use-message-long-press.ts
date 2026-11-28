import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type SyntheticEvent,
} from "react";

import { useMediaQuery } from "@/hooks/use-media-query";

const holdMs = 450;
const pressFeedbackMs = 120;
const moveTolerancePx = 10;
/** A press this soon after a scroll is the finger stopping a momentum scroll. */
const scrollSettleMs = 150;
const interactive = "button, a, input, textarea, [role=button], [contenteditable=true]";

const startsOnControl = (target: EventTarget) =>
  target instanceof Element && target.closest(interactive) !== null;

/**
 * Opens message actions on a touch hold. The timer serves iOS, which sends no `contextmenu`
 * on a hold; Android's `contextmenu` opens them as soon as the browser recognizes the hold.
 * The press that opens the actions swallows its own click, so lifting the finger does not
 * activate what is under it.
 */
export function useMessageLongPress(onLongPress: (() => void) | undefined) {
  const touch = useMediaQuery("(pointer: coarse)");
  const enabled = touch && !!onLongPress;
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const feedback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | undefined>(undefined);
  const fired = useRef(false);
  const lastScroll = useRef(0);
  const [pressing, setPressing] = useState(false);

  const cancel = () => {
    clearTimeout(hold.current);
    clearTimeout(feedback.current);
    origin.current = undefined;
    setPressing(false);
  };
  const fire = () => {
    cancel();
    fired.current = true;
    if ("vibrate" in navigator) navigator.vibrate(10);
    onLongPress?.();
  };

  useEffect(() => {
    if (!enabled) return;
    const scrolled = () => {
      lastScroll.current = performance.now();
    };
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", scrolled, { capture: true });
  }, [enabled]);

  useEffect(
    () => () => {
      clearTimeout(hold.current);
      clearTimeout(feedback.current);
    },
    [],
  );

  if (!enabled) return {};
  return {
    "data-pressing": pressing || undefined,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      cancel();
      fired.current = false;
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      if (startsOnControl(event.target)) return;
      if (performance.now() - lastScroll.current < scrollSettleMs) return;
      origin.current = { x: event.clientX, y: event.clientY };
      feedback.current = setTimeout(() => setPressing(true), pressFeedbackMs);
      hold.current = setTimeout(fire, holdMs);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (!origin.current) return;
      const moved = Math.hypot(event.clientX - origin.current.x, event.clientY - origin.current.y);
      if (moved > moveTolerancePx) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (startsOnControl(event.target)) return;
      event.preventDefault();
      if (!fired.current) fire();
    },
    onClickCapture: (event: SyntheticEvent<HTMLElement>) => {
      if (!fired.current) return;
      fired.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
