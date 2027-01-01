import type { RealtimeUpdate } from "@substrate/contracts/realtime";

/** Read hints can be unscoped. Ask the worker to check the actual displayed IDs. */
export function watchNotificationTray() {
  if (!("serviceWorker" in navigator) || !("Notification" in window)) return;
  let timer: number | undefined;
  const sync = () => {
    if (timer !== undefined || Notification.permission !== "granted") return;
    timer = window.setTimeout(() => {
      timer = undefined;
      navigator.serviceWorker.controller?.postMessage({ type: "SYNC_NOTIFICATIONS" });
    }, 150);
  };
  const resume = () => {
    if (!document.hidden) sync();
  };
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", sync);
  window.addEventListener("pageshow", sync);
  navigator.serviceWorker.addEventListener("controllerchange", sync);
  sync();
  return {
    receive(event: RealtimeUpdate) {
      if (
        event.type === "ready" ||
        (event.type === "change" &&
          (event.domain === "notifications" ||
            event.domain === "attention" ||
            event.domain === "notification-preferences" ||
            event.domain === "access" ||
            (event.domain === "agent-work" && event.scope !== "activity")))
      )
        sync();
    },
    stop() {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", sync);
      window.removeEventListener("pageshow", sync);
      navigator.serviceWorker.removeEventListener("controllerchange", sync);
    },
  };
}
