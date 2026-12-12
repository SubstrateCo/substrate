type VisibilityListener = (visible: boolean) => void;

const listeners = new Map<Element, { notify: VisibilityListener; intersecting: boolean }>();
let observer: IntersectionObserver | null = null;

// Electron keeps the workspace active for notifications even when it is behind another window.
const foreground = () => !document.hidden && document.hasFocus();

function refresh() {
  const active = foreground();
  for (const entry of listeners.values()) {
    if (entry.intersecting) entry.notify(active);
  }
}

function shared(): IntersectionObserver {
  if (observer) return observer;
  observer = new IntersectionObserver((entries) => {
    const active = foreground();
    for (const entry of entries) {
      const listener = listeners.get(entry.target);
      if (!listener) continue;
      listener.intersecting = entry.isIntersecting;
      listener.notify(active && entry.isIntersecting);
    }
  });
  window.addEventListener("focus", refresh);
  window.addEventListener("blur", refresh);
  document.addEventListener("visibilitychange", refresh);
  return observer;
}

export function observeVisibility(element: Element, listener: VisibilityListener): () => void {
  listeners.set(element, { notify: listener, intersecting: false });
  shared().observe(element);
  return () => {
    listeners.delete(element);
    observer?.unobserve(element);
    if (listeners.size) return;
    observer?.disconnect();
    observer = null;
    window.removeEventListener("focus", refresh);
    window.removeEventListener("blur", refresh);
    document.removeEventListener("visibilitychange", refresh);
  };
}
