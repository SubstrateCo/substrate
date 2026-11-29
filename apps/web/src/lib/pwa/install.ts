/** Chromium's install event. The TypeScript DOM library does not declare it. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** How the app can help someone install it, or null when it cannot or need not. */
export type InstallOffer = "prompt" | "apple-guide" | null;

export function installOffer(environment: {
  desktop: boolean;
  standalone: boolean;
  appleMobile: boolean;
  promptAvailable: boolean;
}): InstallOffer {
  if (environment.desktop || environment.standalone) return null;
  if (environment.promptAvailable) return "prompt";
  // Safari has no install API. People add the app from the Share menu.
  return environment.appleMobile ? "apple-guide" : null;
}

/**
 * Whether to show the install notice. Phones get it, because their browsers hide the install
 * action in a menu. Computers keep the user-menu item only.
 */
export function showsInstallNotice(offer: InstallOffer, mobile: boolean) {
  return offer === "apple-guide" || (offer === "prompt" && mobile);
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/**
 * Keeps the browser's install event for a later click. The browser fires it once, often before
 * the app renders. Its own install bar still shows, because the event is not cancelled.
 */
export function captureInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (event) => {
    // SAFETY: browsers fire beforeinstallprompt only as a BeforeInstallPromptEvent.
    deferred = event as BeforeInstallPromptEvent;
    changed();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    changed();
  });
}

export function subscribeInstallPrompt(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const installPromptAvailable = () => deferred !== null;

/** Opens the browser's install dialog. The browser lets each event open it only once. */
export async function promptInstall() {
  const event = deferred;
  if (!event) return;
  deferred = null;
  changed();
  await event.prompt();
}
