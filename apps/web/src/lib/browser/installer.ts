import { installerPlatforms, type InstallerPlatform } from "@substrate/contracts/desktop/links";

import type { BrowserPlatform } from "./platform";
import type { ResourceStatus } from "@/lib/resource-state";

/**
 * The desktop OS of the browser, from the user agent string. Every major browser keeps the OS
 * token there. iPadOS reports itself as a Mac, so a touch screen rules a Mac out.
 */
export function browserInstallerPlatform(browser: BrowserPlatform): InstallerPlatform | undefined {
  if (/Windows NT/i.test(browser.userAgent)) return "windows";
  if (/Macintosh/i.test(browser.userAgent) && browser.maxTouchPoints <= 1) return "mac";
  return undefined;
}

export function chooseInstallers(
  available: Record<InstallerPlatform, boolean>,
  detected: InstallerPlatform | undefined,
) {
  const published = installerPlatforms.filter((platform) => available[platform]);
  const primary = published.filter(
    (platform) => platform === detected || (detected === "mac" && platform === "mac-x64"),
  );
  return { primary, others: published.filter((platform) => !primary.includes(platform)) };
}

export type InstallMode =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "download"; platforms: [InstallerPlatform, ...InstallerPlatform[]] }
  | { kind: "browser" };

export function installMode(release: ResourceStatus, primary: InstallerPlatform[]): InstallMode {
  if (release === "loading") return { kind: "loading" };
  if (release === "error" || release === "unavailable") return { kind: "error" };
  const [first, ...rest] = primary;
  return first ? { kind: "download", platforms: [first, ...rest] } : { kind: "browser" };
}
