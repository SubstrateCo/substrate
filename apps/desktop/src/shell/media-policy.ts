import { navigationTarget } from "./navigation.ts";

export function allowedMediaPermission(
  // Unknown Electron permissions must reach the deny-by-default branch.
  // oxlint-disable-next-line deslop/prefer-literal-union
  permission: string,
  details: {
    isMainFrame: boolean;
    requestingUrl?: string;
    mediaTypes?: string[];
    mediaType?: string;
  },
  rendererURL: string,
  allowDisplayCapture: () => boolean = () => false,
) {
  if (
    !details.isMainFrame ||
    !details.requestingUrl ||
    navigationTarget(details.requestingUrl, rendererURL) !== "internal"
  )
    return false;
  if (permission === "fullscreen") return true;
  if (permission === "clipboard-sanitized-write") return true;
  if (permission === "display-capture") return allowDisplayCapture();
  if (permission !== "media") return false;
  const types = details.mediaTypes ?? (details.mediaType ? [details.mediaType] : []);
  // Electron 43 reports display capture as media with no device mediaTypes.
  // Permit that only for a short-lived, one-shot intent from this trusted frame.
  if (details.mediaTypes?.length === 0) return allowDisplayCapture();
  return types.length > 0 && types.every((type) => type === "audio" || type === "video");
}
