import { isAppleMobile, isMobileBrowser } from "./platform";
import { agentWorkBridge, attentionBridge, harnessBridge, isDesktop } from "@/lib/desktop/bridges";

export type ClientDisplayMode = "browser" | "standalone" | "fullscreen";

function currentDisplayMode(): ClientDisplayMode {
  if (matchMedia("(display-mode: fullscreen)").matches) return "fullscreen";
  if (matchMedia("(display-mode: standalone)").matches) return "standalone";
  return "browser";
}

/** Client support only. Agent readiness, home-device access, and admission are separate. */
export function getClientEnvironment(displayMode = currentDisplayMode()) {
  return {
    runtime: isDesktop() ? ("electron" as const) : ("web" as const),
    displayMode,
    mobilePlatform: isMobileBrowser(navigator),
    appleMobile: isAppleMobile(navigator),
    capabilities: {
      localHarness: !!harnessBridge(),
      localAgentWork: !!agentWorkBridge(),
      desktopAttention: !!attentionBridge(),
    },
  };
}
