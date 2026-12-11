import { compatibilityBridge, hasDesktopAuth, updatesBridge, windowBridge } from "./bridges";

/** Missing native safety capabilities must not turn a desktop into a browser workflow. */
export function desktopSafetyBridges() {
  const desktopAuth = hasDesktopAuth();
  const compatibility = compatibilityBridge();
  const updates = updatesBridge();
  const nativeBridge = windowBridge() || compatibility || updates;
  if (!desktopAuth && !nativeBridge) return { status: "browser" } as const;
  if (!desktopAuth || !compatibility || !updates) return { status: "unavailable" } as const;
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Preload capabilities vary by installed desktop version; subscriptions must be callable.
  const compatibilityAvailable = typeof compatibility.onChange === "function";
  const prepare =
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Older preload versions can lack the draft-consent subscription.
    typeof updates.onPrepare === "function" ? updates.onPrepare.bind(updates) : undefined;
  if (!compatibilityAvailable || !prepare) return { status: "unavailable" } as const;
  return { status: "ready", compatibility, prepare } as const;
}
