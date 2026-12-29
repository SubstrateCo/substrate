import {
  desktopOrigin,
  desktopPath,
  meetingWindowName,
  meetingWindowPath,
} from "@substrate/contracts/desktop/links";
import { navigationChannel } from "@substrate/contracts/desktop/window-ipc";

export const applicationURL = new URL(process.env.SUBSTRATE_WEB_URL ?? "http://localhost:3000")
  .origin;
export const bundledApplicationURL = desktopOrigin;

export function navigateWorkspace(
  window: {
    loadURL(url: string): Promise<void>;
    webContents: { getURL(): string; send(channel: string, href: string): void };
  },
  destination: string,
  rendererURL: string,
  ready: boolean,
) {
  if (navigationTarget(destination, rendererURL) !== "internal") return;
  const url = new URL(destination);
  const href = desktopPath.safeParse(url.pathname + url.search + url.hash);
  if (!href.success) return;
  if (ready && navigationTarget(window.webContents.getURL(), rendererURL) === "internal") {
    window.webContents.send(navigationChannel, href.data);
  } else {
    void window.loadURL(destination).catch(console.error);
  }
}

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
  if (url.pathname === "/api/v1/mcp-connections/oauth/browser-start") return "external";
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
