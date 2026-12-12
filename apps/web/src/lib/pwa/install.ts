import { createInstallPrompt } from "./install-prompt";

interface InstalledAppsNavigator extends Navigator {
  getInstalledRelatedApps?(): Promise<{ platform: string }[]>;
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

const install = createInstallPrompt(async () => {
  // The manifest declares only Substrate itself as a related web app.
  const browser: InstalledAppsNavigator = navigator;
  const apps = await browser.getInstalledRelatedApps?.();
  return apps?.some((app) => app.platform === "webapp");
});

/**
 * Suppresses the browser's automatic banner and offers one controlled install action instead.
 * Recheck on return to a tab: the person may have installed or removed the app elsewhere.
 */
export function captureInstallPrompt() {
  void install.refresh();
  window.addEventListener("beforeinstallprompt", (event) => {
    // SAFETY: browsers fire beforeinstallprompt only as a BeforeInstallPromptEvent.
    install.capture(event as Event & { prompt(): Promise<void> });
  });
  window.addEventListener("appinstalled", () => install.markInstalled());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void install.refresh();
  });
}

export const subscribeInstallPrompt = install.subscribe;
export const installPromptAvailable = install.getSnapshot;

/** Opens the browser's install dialog. The browser lets each event open it only once. */
export const promptInstall = install.prompt;
