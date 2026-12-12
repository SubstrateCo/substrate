import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

const holdMs = 450;
const moveTolerance = 12;
const replyDistance = 72;
const scrollSettleMs = 150;
const controls =
  "button, a, input, textarea, select, [role=button], [role=slider], [contenteditable], audio, video";
const onControl = (target: EventTarget) =>
  target instanceof Element && target.closest(controls) !== null;
const hasSelection = () => !!window.getSelection()?.toString();

// Rows share one passive timestamp listener. Scrolling never updates row state here.
let lastScroll: number | null = null;
let scrollUsers = 0;
const recordScroll = () => {
  lastScroll = performance.now();
};
function trackScroll() {
  if (scrollUsers++ === 0)
    document.addEventListener("scroll", recordScroll, { capture: true, passive: true });
  return () => {
    if (--scrollUsers === 0) {
      document.removeEventListener("scroll", recordScroll, { capture: true });
      lastScroll = null;
    }
  };
}

/** A sheet may mount under a held finger. Its release must not click the new overlay. */
function suppressHoldRelease(pointerId: number) {
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(expiry);
    document.removeEventListener("click", click, true);
    document.removeEventListener("pointerup", release, true);
    document.removeEventListener("pointercancel", release, true);
    document.removeEventListener("pointerdown", stop, true);
  };
  const click = (event: globalThis.MouseEvent) => {
    if (event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stop();
  };
  const release = (event: globalThis.PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    expiry = setTimeout(stop, 700);
  };
  document.addEventListener("click", click, true);
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
  // A fresh press is intentional, not the generated click from the hold.
  document.addEventListener("pointerdown", stop, true);
  return stop;
}

type Gesture = {
  id: number;
  x: number;
  y: number;
  distance: number;
  swiping: boolean;
};

/** One owner for hold and swipe: neither can fire after scrolling or the other gesture. */
export function useMessageTouch({
  onLongPress,
  onReply,
}: {
  onLongPress?: () => void;
  onReply?: () => void;
}) {
  const gesture = useRef<Gesture | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const feedback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopWatching = useRef<(() => void) | undefined>(undefined);
  const stopReleaseGuard = useRef<(() => void) | undefined>(undefined);
  const suppressClick = useRef(false);
  const [pressing, setPressing] = useState(false);
  const [distance, setDistance] = useState(0);
  const enabled = !!(onLongPress || onReply);

  const clearTimers = () => {
    clearTimeout(hold.current);
    clearTimeout(feedback.current);
  };
  const cancel = () => {
    clearTimers();
    stopWatching.current?.();
    stopWatching.current = undefined;
    gesture.current = null;
    setPressing(false);
    setDistance(0);
  };
  const openActions = () => {
    if (!gesture.current || hasSelection()) {
      cancel();
      return;
    }
    const pointerId = gesture.current.id;
    cancel();
    suppressClick.current = true;
    stopReleaseGuard.current?.();
    stopReleaseGuard.current = suppressHoldRelease(pointerId);
    if ("vibrate" in navigator) navigator.vibrate(10);
    onLongPress?.();
  };

  useEffect(() => () => stopReleaseGuard.current?.(), []);

  useEffect(() => {
    if (!enabled) return;
    const stopTracking = trackScroll();
    return () => {
      cancel();
      stopTracking();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Register shared timestamp tracking once; pointer handlers own active gesture callbacks.
  }, [enabled]);

  return {
    distance,
    ready: distance >= replyDistance,
    handlers: enabled
      ? {
          "data-pressing": pressing || undefined,
          onPointerDown: (event: PointerEvent<HTMLElement>) => {
            cancel();
            suppressClick.current = false;
            if (event.pointerType !== "touch" || !event.isPrimary) return;
            if (onControl(event.target) || hasSelection()) return;
            if (lastScroll !== null && performance.now() - lastScroll < scrollSettleMs) return;
            // Leave browser back/forward edge gestures alone.
            if (event.clientX < 24 || event.clientX > window.innerWidth - 24) return;
            gesture.current = {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              distance: 0,
              swiping: false,
            };
            // Only an active gesture watches cancellation. Idle rows have no selection listener
            // and do not reset state when the conversation scrolls.
            const selectionChanged = () => {
              if (hasSelection()) cancel();
            };
            // A horizontal fling can make Chromium consume the next tap as a
            // scroll stop, even after the thread has replaced this message.
            const row = event.currentTarget;
            const preventFling = (move: TouchEvent) => {
              if (gesture.current?.swiping && move.cancelable) move.preventDefault();
            };
            row.addEventListener("touchmove", preventFling, { passive: false });
            document.addEventListener("scroll", cancel, { capture: true, passive: true });
            document.addEventListener("selectionchange", selectionChanged);
            stopWatching.current = () => {
              row.removeEventListener("touchmove", preventFling);
              document.removeEventListener("scroll", cancel, { capture: true });
              document.removeEventListener("selectionchange", selectionChanged);
            };
            if (onLongPress) {
              feedback.current = setTimeout(() => setPressing(true), 120);
              hold.current = setTimeout(openActions, holdMs);
            }
          },
          onPointerMove: (event: PointerEvent<HTMLElement>) => {
            const current = gesture.current;
            if (!current || current.id !== event.pointerId) return;
            const dx = event.clientX - current.x;
            const dy = Math.abs(event.clientY - current.y);
            if (hasSelection()) {
              cancel();
              return;
            }
            if (!current.swiping) {
              if (Math.hypot(dx, dy) < moveTolerance) return;
              clearTimers();
              setPressing(false);
              if (!onReply || dx < moveTolerance || dx < dy * 1.5) {
                cancel();
                return;
              }
              current.swiping = true;
              suppressClick.current = true;
              // Keep implicit touch capture on the original child. Re-targeting it to this row
              // emits a bubbling lostpointercapture and would cancel the swipe.
            }
            if (dx < 0 || dy > Math.max(24, dx * 0.75)) {
              cancel();
              return;
            }
            current.distance = dx;
            // Direct manipulation, not an animation. Resistance limits displacement.
            setDistance(
              dx <= replyDistance ? dx : replyDistance + Math.min(24, (dx - replyDistance) / 4),
            );
          },
          onPointerUp: (event: PointerEvent<HTMLElement>) => {
            const current = gesture.current;
            const reply =
              current?.id === event.pointerId &&
              current.swiping &&
              current.distance >= replyDistance &&
              !hasSelection();
            cancel();
            if (reply) {
              if ("vibrate" in navigator) navigator.vibrate(10);
              onReply?.();
            }
          },
          onPointerCancel: cancel,
          onLostPointerCapture: cancel,
          onContextMenu: (event: MouseEvent<HTMLElement>) => {
            if (onControl(event.target) || hasSelection()) return;
            if (gesture.current || suppressClick.current) event.preventDefault();
            if (onLongPress && !gesture.current?.swiping) openActions();
          },
          onClickCapture: (event: MouseEvent<HTMLElement>) => {
            if (!suppressClick.current || event.detail === 0) return;
            suppressClick.current = false;
            event.preventDefault();
            event.stopPropagation();
          },
        }
      : {},
  };
}
