import { desktopOrigin } from "@substrate/contracts/desktop/links";
import { meetingWindowName, meetingWindowPath } from "@substrate/contracts/desktop/meeting-window";

export const applicationURL = new URL(process.env.SUBSTRATE_WEB_URL ?? "http://localhost:3000")
  .origin;
export const bundledApplicationURL = desktopOrigin;

export function navigationTarget(value: string, appURL = applicationURL) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return "blocked";
  }
  if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) {
    return "blocked";
  }
  return url.origin === appURL ? "internal" : "external";
}

/** True for the meeting route of the renderer: the only page a meeting window may load. */
export function isMeetingWindowURL(url: string, rendererURL: string) {
  return (
    navigationTarget(url, rendererURL) === "internal" && new URL(url).pathname === meetingWindowPath
  );
}

export function allowsMeetingWindow(
  url: string,
  frameName: string,
  openerURL: string,
  rendererURL: string,
) {
  return (
    frameName === meetingWindowName &&
    navigationTarget(openerURL, rendererURL) === "internal" &&
    isMeetingWindowURL(url, rendererURL)
  );
}
