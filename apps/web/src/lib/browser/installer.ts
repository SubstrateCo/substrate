import { installerPlatforms, type InstallerPlatform } from "@substrate/contracts/desktop/links";

import type { BrowserPlatform } from "./platform";
import type { ResourceStatus } from "@/lib/resource-state";

export function isMacBrowser(browser: BrowserPlatform) {
  return /Macintosh/i.test(browser.userAgent) && browser.maxTouchPoints <= 1;
}

type InstallerArchitecture = "x64" | "arm64";
type InstallerBrowser = BrowserPlatform & {
  userAgentData?: {
    getHighEntropyValues: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>;
  };
};

/** MacIntel and "Intel Mac OS X" also occur on Apple Silicon. Only use explicit CPU hints. */
export async function browserInstallerArchitecture(
  browser: InstallerBrowser,
): Promise<InstallerArchitecture | undefined> {
  if (!isMacBrowser(browser)) return undefined;
  try {
    const hints = await browser.userAgentData?.getHighEntropyValues(["architecture", "bitness"]);
    if (hints?.bitness !== "64") return undefined;
    if (hints.architecture === "arm") return "arm64";
    if (hints.architecture === "x86") return "x64";
  } catch {
    // Safari, Firefox and browsers denying client hints must keep the manual choices.
  }
  return undefined;
}

export function browserInstallerPlatform(
  browser: BrowserPlatform,
  architecture?: InstallerArchitecture,
): InstallerPlatform | undefined {
  if (/Windows NT/i.test(browser.userAgent)) return "windows";
  if (isMacBrowser(browser)) {
    if (architecture === "arm64") return "mac";
    if (architecture === "x64") return "mac-x64";
  }
  return undefined;
}

export function chooseInstallers(
  available: Record<InstallerPlatform, boolean>,
  detected: InstallerPlatform | undefined,
  isMac = false,
) {
  const published = installerPlatforms.filter((platform) => available[platform]);
  if (isMac && !detected)
    return {
      primary: undefined,
      macChoices: published.filter((platform) => platform !== "windows"),
      others: published.filter((platform) => platform === "windows"),
    };
  const primary = detected && available[detected] ? detected : undefined;
  return { primary, others: published.filter((platform) => platform !== primary) };
}

export type InstallMode =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "download"; platform: InstallerPlatform }
  | { kind: "choose"; platforms: InstallerPlatform[] }
  | { kind: "browser" };

export function installMode(
  release: ResourceStatus,
  primary: InstallerPlatform | undefined,
  macChoices: InstallerPlatform[] = [],
): InstallMode {
  if (release === "loading") return { kind: "loading" };
  if (release === "error" || release === "unavailable") return { kind: "error" };
  if (macChoices.length) return { kind: "choose", platforms: macChoices };
  return primary ? { kind: "download", platform: primary } : { kind: "browser" };
}
