// Chromium can group watchers created without a fresh user activation. Share
// one across nested sheets so a single Back only dismisses the top layer.
let layers = 0;
let watcher: (EventTarget & { destroy(): void }) | undefined;

// Browser history gestures can bypass CloseWatcher. Only consume Back if the
// top layer handled Escape; otherwise let the normal navigation guards run.
export function dismissPhoneOverlay() {
  if (!layers) return false;
  return !(document.activeElement ?? document).dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
}

function arm() {
  if (!("CloseWatcher" in window)) return;
  // SAFETY: Chromium exposes the standard CloseWatcher constructor, absent from our DOM types.
  const Watcher = window.CloseWatcher as new () => EventTarget & { destroy(): void };
  watcher = new Watcher();
  watcher.addEventListener("close", () => {
    arm();
    dismissPhoneOverlay();
  });
}

export function watchBack() {
  if (layers === 0) arm();
  layers++;
  return () => {
    layers--;
    if (layers === 0) {
      watcher?.destroy();
      watcher = undefined;
    }
  };
}
