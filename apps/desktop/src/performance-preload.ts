import { countAnimations } from "./app/animation-counts.ts";
import { ipcRenderer, webFrame } from "electron";

function inputAge(now: number, lastInput?: number) {
  if (lastInput === undefined) return "none";
  const age = now - lastInput;
  if (age < 10_000) return "<10s";
  return age < 60_000 ? "<1m" : "1m+";
}

export function observeRenderer(surface: "workspace" | "meeting" | "overlay") {
  let lastInput: number | undefined;
  function input(event: Event) {
    if (event.isTrusted) lastInput = performance.now();
  }
  for (const event of ["keydown", "pointerdown", "wheel"])
    window.addEventListener(event, input, { capture: true, passive: true });

  // Count slow frames without scheduling frames or retaining script attribution.
  let longFrames = 0;
  let longFrameMs = 0;
  if (PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longFrames++;
        longFrameMs += entry.duration;
      }
    }).observe({ type: "long-animation-frame" });
  }

  ipcRenderer.on("performance:sample", (_event, sequence: number) => {
    const now = performance.now();
    const chromium: Performance & { memory?: { usedJSHeapSize: number } } = performance;
    const memory = chromium.memory;
    ipcRenderer.send("performance:reply", sequence, {
      surface,
      pageAgeMs: Math.round(now),
      inputAge: inputAge(now, lastInput),
      ...countAnimations(document.getAnimations()),
      longFrames,
      longFrameMs: Math.round(longFrameMs),
      heapKiB: memory && Math.round(memory.usedJSHeapSize / 1024),
      imageCacheKiB: Math.round(webFrame.getResourceUsage().images.size / 1024),
    });
  });
}
