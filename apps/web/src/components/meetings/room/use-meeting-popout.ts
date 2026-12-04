import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

function syncTheme(target: Document) {
  target.documentElement.className = document.documentElement.className;
  target.documentElement.style.cssText = document.documentElement.style.cssText;
}

function prepareDocument(target: Document) {
  syncTheme(target);
  for (const style of document.querySelectorAll('style, link[rel="stylesheet"]'))
    target.head.append(style.cloneNode(true));
  target.body.className = "h-screen overflow-hidden bg-surface text-foreground";
}

/** The main renderer owns media. This blank child is only a portal target. */
export function useMeetingPopout(onReturn: () => void) {
  const [target, setTarget] = useState<Window | null>(null);
  useEffect(() => {
    if (!target) return;
    prepareDocument(target.document);
    const observer = new MutationObserver(() => syncTheme(target.document));
    observer.observe(document.documentElement, { attributes: true });
    const returned = () => {
      setTarget(null);
      onReturn();
      window.focus();
    };
    const close = () => target.close();
    target.addEventListener("pagehide", returned);
    window.addEventListener("pagehide", close);
    return () => {
      observer.disconnect();
      target.removeEventListener("pagehide", returned);
      window.removeEventListener("pagehide", close);
      target.close();
    };
  }, [onReturn, target]);
  const owner = target ?? window;
  const subscribe = useCallback(
    (changed: () => void) => {
      owner.document.addEventListener("visibilitychange", changed);
      return () => owner.document.removeEventListener("visibilitychange", changed);
    },
    [owner],
  );
  const visible = useSyncExternalStore(
    subscribe,
    () => owner.document.visibilityState === "visible",
    () => true,
  );
  return {
    target,
    visible,
    open() {
      if (target && !target.closed) {
        target.focus();
        return true;
      }
      const child = window.open("about:blank", "substrate-meeting", "popup,width=960,height=720");
      if (!child) return false;
      child.document.title = "Meeting — Substrate";
      setTarget(child);
      return true;
    },
    close() {
      target?.close();
    },
  };
}
