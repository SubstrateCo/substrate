import { QueryClientProvider } from "@tanstack/react-query";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { createAppQueryClient } from "./router";
import { Application } from "@/components/compatibility/application";
import { DesktopFrame } from "@/components/desktop/desktop-frame";
import { PhoneOverlay } from "@/components/pwa/phone-overlay";
import { ScrollbarVisibility } from "@/components/scroll/scrollbar-visibility";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { ThemedToaster } from "@/components/theme/themed-toaster";
import { OverlayAccessoryProvider } from "@/components/ui/overlay-accessory";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isDesktop } from "@/lib/desktop/bridges";
import { schemaIssueMessage } from "@/lib/forms/validation-messages";
import { registerServiceWorker } from "@/lib/push/register";
import { captureInstallPrompt } from "@/lib/pwa/install";
import { canStageShares, shareDrafts } from "@/lib/sharing/browser-store";
import { z } from "zod";
import "./styles/index.css";

z.config({ customError: schemaIssueMessage });
// The desktop app shows native alerts, so only browsers run the service worker.
if (!isDesktop()) {
  registerServiceWorker();
  captureInstallPrompt();
  if (canStageShares()) void shareDrafts.prune().catch(() => {});
}

const queryClient = createAppQueryClient();

function renderPhoneOverlay(draggable: boolean) {
  return <PhoneOverlay draggable={draggable} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ScrollbarVisibility />
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={350}>
          <OverlayAccessoryProvider value={renderPhoneOverlay}>
            <DesktopFrame>
              <Application queryClient={queryClient} />
              <ThemedToaster position="bottom-right" closeButton />
            </DesktopFrame>
          </OverlayAccessoryProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
