import { useEffect, useRef, type PointerEvent } from "react";

import { useCoarsePointer } from "@/hooks/media/use-coarse-pointer";
import { useMinWidth } from "@/hooks/media/use-min-width";
import { dismissPhoneOverlay, watchBack } from "@/lib/navigation/phone-overlay";

export function PhoneOverlay({ draggable = false }: { draggable?: boolean }) {
  const narrow = !useMinWidth("md");
  const coarsePointer = useCoarsePointer();
  const phone = narrow && coarsePointer;
  const drag = useRef<{ start: number; time: number; panel: HTMLElement } | null>(null);
  const settling = useRef<Animation | null>(null);
  useEffect(() => {
    if (phone) return watchBack();
  }, [phone]);

  if (!phone || !draggable) return null;
  function finish(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || !event.isPrimary) return;
    drag.current = null;
    const { panel, start, time } = gesture;
    const distance = Math.max(0, event.clientY - start);
    const flick = distance > 36 && distance > (event.timeStamp - time) * 0.65;
    const dismiss =
      event.type === "pointerup" && (flick || distance > Math.min(96, panel.offsetHeight / 3));
    panel.style.removeProperty("transform");
    if (dismiss) dismissPhoneOverlay();
    if (distance && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // Add the remaining drag offset to the sheet's exit so it doesn't jump back on release.
      settling.current = panel.animate(
        [{ transform: `translateY(${distance}px)` }, { transform: "none" }],
        {
          composite: "add",
          duration: 150,
          easing: dismiss ? "cubic-bezier(0.32, 0.72, 0, 1)" : "ease-out",
        },
      );
    }
  }
  return (
    <div
      aria-hidden="true"
      className="mx-auto flex h-8 w-2/3 shrink-0 touch-none items-center justify-center select-none"
      onPointerDown={(event) => {
        const panel = event.currentTarget.parentElement;
        if (!panel || !event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        settling.current?.cancel();
        drag.current = { panel, start: event.clientY, time: event.timeStamp };
      }}
      onPointerMove={(event) => {
        if (!event.isPrimary || !drag.current) return;
        const { panel, start } = drag.current;
        panel.style.transform = `translateY(${Math.max(0, event.clientY - start)}px)`;
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
    >
      <span className="h-1 w-10 rounded-full bg-muted-foreground/40" />
    </div>
  );
}
