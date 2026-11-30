import { useSyncExternalStore } from "react";

import { isDesktop } from "@/lib/desktop/auth";
import { isAppleMobile } from "@/lib/push/support";
import { installOffer, installPromptAvailable, subscribeInstallPrompt } from "@/lib/pwa/install";

export function useInstallOffer() {
  const promptAvailable = useSyncExternalStore(
    subscribeInstallPrompt,
    installPromptAvailable,
    () => false,
  );
  return installOffer({
    desktop: isDesktop(),
    standalone: matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches,
    appleMobile: isAppleMobile(navigator),
    promptAvailable,
  });
}
