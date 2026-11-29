/** Whether this browser can get Web Push alerts, and whether it gets them now. */
export type PushState = "unavailable" | "needs-install" | "blocked" | "off" | "on";

export interface PushEnvironment {
  /** The server sends Web Push. */
  configured: boolean;
  /** The app's service worker is registered. */
  serviceWorker: boolean;
  pushManager: boolean;
  /** Null when the browser has no Notification API. */
  permission: NotificationPermission | null;
  /** An iPhone or iPad, where only an app added to the Home Screen gets push. */
  appleMobile: boolean;
  standalone: boolean;
  subscribed: boolean;
}

export function pushState(environment: PushEnvironment): PushState {
  if (!environment.configured) return "unavailable";
  if (environment.appleMobile && !environment.standalone) return "needs-install";
  if (!environment.serviceWorker || !environment.pushManager || environment.permission === null)
    return "unavailable";
  if (environment.permission === "denied") return "blocked";
  return environment.subscribed && environment.permission === "granted" ? "on" : "off";
}

/** iPadOS reports itself as a Mac, so a touch screen on a Mac user agent marks an iPad. */
export function isAppleMobile(browser: Pick<Navigator, "userAgent" | "maxTouchPoints">) {
  if (/iPhone|iPad|iPod/i.test(browser.userAgent)) return true;
  return /Macintosh/i.test(browser.userAgent) && browser.maxTouchPoints > 1;
}

/** Push services take the server's public key as bytes. */
export function applicationServerKey(publicKey: string) {
  const base64 = publicKey.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
