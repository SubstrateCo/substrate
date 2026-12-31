export type Visibility = "hidden" | "still" | "live";
type VisibilityListener = (visibility: Visibility) => void;

const listeners = new Map<Element, { notify: VisibilityListener; intersecting: boolean }>();
let observer: IntersectionObserver | null = null;

// Electron keeps the workspace active for notifications even when it is behind another window.
function pageVisibility(): Visibility {
  if (document.hidden) return "hidden";
  return document.hasFocus() ? "live" : "still";
}

function refresh() {
  const active = pageVisibility();
  for (const entry of listeners.values()) if (entry.intersecting) entry.notify(active);
}

function toggle(on: boolean) {
  const op = on ? "addEventListener" : "removeEventListener";
  window[op]("focus", refresh);
  window[op]("blur", refresh);
  document[op]("visibilitychange", refresh);
}

export function observeVisibility(element: Element, listener: VisibilityListener): () => void {
  listeners.set(element, { notify: listener, intersecting: false });
  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      const active = pageVisibility();
      for (const entry of entries) {
        const item = listeners.get(entry.target);
        if (!item) continue;
        item.intersecting = entry.isIntersecting;
        item.notify(entry.isIntersecting ? active : "hidden");
      }
    });
    toggle(true);
  }
  observer.observe(element);
  return () => {
    listeners.delete(element);
    observer?.unobserve(element);
    if (listeners.size) return;
    observer?.disconnect();
    observer = null;
    toggle(false);
  };
}
