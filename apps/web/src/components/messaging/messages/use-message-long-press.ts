import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

import { useMediaQuery } from "@/hooks/use-media-query";

export function useMessageLongPress(enabled: boolean) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const row = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | undefined>(undefined);
  const [open, setOpen] = useState(false);

  const cancel = () => {
    clearTimeout(timer.current);
    origin.current = undefined;
  };

  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !row.current?.contains(event.target)) setOpen(false);
    };
    const close = () => setOpen(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("scroll", close, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("scroll", close, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return {
    ref: row,
    "data-touch-actions": open || undefined,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      cancel();
      const primaryTouch = event.pointerType === "touch" && event.isPrimary;
      if (!enabled || !mobile) return;
      if (!primaryTouch || !(event.target instanceof Element)) return;
      if (event.target.closest("button, a, input, textarea, [role=button], [contenteditable=true]"))
        return;
      origin.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        origin.current = undefined;
        setOpen(true);
      }, 500);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (
        origin.current &&
        Math.hypot(event.clientX - origin.current.x, event.clientY - origin.current.y) > 10
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if (open || origin.current) event.preventDefault();
    },
  };
}
