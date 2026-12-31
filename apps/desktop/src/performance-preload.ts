import { countAnimations } from "./app/animation-counts.ts";
import { trackRendererActivity } from "./app/renderer-activity.ts";
import { ipcRenderer, webFrame } from "electron";

export function observeRenderer(surface: "workspace" | "meeting" | "overlay") {
  const activity = trackRendererActivity({
    window,
    document,
    now: () => performance.now(),
    observe(type, record) {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) return false;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) record(entry.duration);
      }).observe({ type });
      return true;
    },
  });

  ipcRenderer.on("performance:sample", (_event, sequence: number) => {
    const chromium: Performance & { memory?: { usedJSHeapSize: number } } = performance;
    const memory = chromium.memory;
    const { images } = webFrame.getResourceUsage();
    ipcRenderer.send("performance:reply", sequence, {
      surface,
      ...activity(),
      ...countAnimations(document.getAnimations()),
      runningAvatars: document.querySelectorAll("svg[data-avatar-running]").length,
      editableFocused: document.hasFocus() && !!document.activeElement?.matches(":read-write"),
      heapKiB: memory && Math.round(memory.usedJSHeapSize / 1024),
      imageCacheKiB: Math.round(images.size / 1024),
      liveImageCacheKiB: Math.round(images.liveSize / 1024),
      imageCacheCount: images.count,
    });
  });
}
