import { useEffectEvent, useLayoutEffect, type RefObject } from "react";

const settleMs = 150;

export function useFitRows(
  results: RefObject<HTMLElement | null>,
  onFit: ((rows: number) => void) | undefined,
) {
  const report = useEffectEvent((rows: number) => onFit?.(rows));
  const enabled = !!onFit;
  useLayoutEffect(() => {
    const element = results.current;
    if (!element || !enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, settleMs);
    });
    const measure = () => {
      const body = element.querySelector("tbody");
      if (!body) return;
      const scroller = body.closest("[data-slot=table-container]");
      const frame = scroller?.parentElement;
      const row = body.querySelector("tr")?.getBoundingClientRect().height;
      if (!scroller || !frame || !row) return;
      // Loaded rows can be taller than skeleton rows, so measure again when the body changes.
      observer.observe(body);
      // Include the header even when the frame is shorter than its scrollable content.
      const chrome =
        frame.getBoundingClientRect().height -
        scroller.clientHeight +
        scroller.scrollHeight -
        body.getBoundingClientRect().height;
      report(Math.max(1, Math.floor((element.clientHeight - chrome) / row)));
    };
    measure();
    observer.observe(element);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [results, enabled]);
}
