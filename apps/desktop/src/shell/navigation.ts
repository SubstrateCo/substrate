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

export function allowsMeetingWindow(
  url: string,
  frameName: string,
  openerURL: string,
  rendererURL: string,
) {
  return (
    frameName === meetingWindowName &&
    navigationTarget(openerURL, rendererURL) === "internal" &&
    navigationTarget(url, rendererURL) === "internal" &&
    new URL(url).pathname === meetingWindowPath
  );
}
