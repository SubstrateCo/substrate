import { QueryClientProvider } from "@tanstack/react-query";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { createAppQueryClient } from "./router";
import { Application } from "@/components/compatibility/application";
import { DesktopFrame } from "@/components/desktop/desktop-frame";
import { ScrollbarVisibility } from "@/components/scroll/scrollbar-visibility";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isDesktop } from "@/lib/desktop/auth";
import { schemaIssueMessage } from "@/lib/forms/validation-messages";
import { registerServiceWorker } from "@/lib/push/register";
import { captureInstallPrompt } from "@/lib/pwa/install";
import { canStageShares, shareDrafts } from "@/lib/sharing/browser-store";
import { z } from "zod";
import "./styles.css";

z.config({ customError: schemaIssueMessage });
// The desktop app shows native alerts, so only browsers run the service worker.
if (!isDesktop()) {
  registerServiceWorker();
  captureInstallPrompt();
  if (canStageShares()) void shareDrafts.prune().catch(() => {});
}

const queryClient = createAppQueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ScrollbarVisibility />
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={350}>
          <DesktopFrame>
            <Application queryClient={queryClient} />
            <Toaster position="bottom-right" closeButton />
          </DesktopFrame>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
