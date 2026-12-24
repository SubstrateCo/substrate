import { useSyncExternalStore } from "react";

import { useClientEnvironment } from "./use-client-environment";
import { installOffer, installPromptAvailable, subscribeInstallPrompt } from "@/lib/pwa/install";

export function useInstallOffer() {
  const environment = useClientEnvironment();
  const promptAvailable = useSyncExternalStore(
    subscribeInstallPrompt,
    installPromptAvailable,
    () => false,
  );
  return installOffer({
    desktop: environment.runtime === "electron",
    standalone: environment.displayMode !== "browser",
    appleMobile: environment.appleMobile,
    promptAvailable,
  });
}
