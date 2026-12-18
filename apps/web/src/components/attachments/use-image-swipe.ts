import { useRef, type PointerEvent } from "react";

type Drag = {
  pointer: number;
  x: number;
  y: number;
  axis?: "horizontal" | "down";
};

/** At fit size the gallery owns one finger. Zoomed images belong to the browser's scroll pane. */
export function useImageSwipe({
  zoom,
  count,
  onNext,
  onPrevious,
  onClose,
}: {
  zoom: number;
  count: number;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}) {
  const drag = useRef<Drag | null>(null);
  function reset(stage: HTMLElement) {
    drag.current = null;
    stage.style.removeProperty("translate");
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const stage = event.currentTarget;
    const offset = stage.style.translate;
    reset(stage);
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (event.type === "pointerup" && zoom === 1 && (window.visualViewport?.scale ?? 1) === 1) {
      if (start.axis === "down" && dy > 80 && dy > Math.abs(dx) * 1.5) return onClose();
      if (start.axis === "horizontal" && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) onNext();
        else onPrevious();
        return;
      }
    }
    if (offset && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      stage.animate([{ translate: offset }, { translate: "none" }], {
        duration: 150,
        easing: "ease-out",
      });
  }
  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      reset(event.currentTarget);
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      if (zoom !== 1 || (window.visualViewport?.scale ?? 1) !== 1) return;
      if (event.clientX < 24 || event.clientX > window.innerWidth - 24) return;
      drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
    },
    onPointerMoveCapture(event: PointerEvent<HTMLDivElement>) {
      const start = drag.current;
      if (!start || start.pointer !== event.pointerId) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!start.axis) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return;
        if (count > 1 && Math.abs(dx) > Math.abs(dy) * 1.5) start.axis = "horizontal";
        else if (dy > Math.abs(dx) * 1.5) start.axis = "down";
        else return reset(event.currentTarget);
      }
      event.currentTarget.style.translate =
        start.axis === "horizontal" ? `${dx}px 0` : `0 ${Math.max(0, dy)}px`;
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
  };
}
