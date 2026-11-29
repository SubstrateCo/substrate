import { registerSW } from "virtual:pwa-register";

/** Registers the app's service worker. A new version reloads the app once it takes over. */
export function registerServiceWorker() {
  if ("serviceWorker" in navigator) void registerSW({ immediate: true });
}
