export type BrowserPlatform = Pick<Navigator, "userAgent" | "maxTouchPoints">;

/** iPadOS reports itself as a Mac, so a touch screen on a Mac user agent marks an iPad. */
export function isAppleMobile(browser: BrowserPlatform) {
  if (/iPhone|iPad|iPod/i.test(browser.userAgent)) return true;
  return /Macintosh/i.test(browser.userAgent) && browser.maxTouchPoints > 1;
}

/** Phones and tablets cannot run the desktop app. */
export function isMobileBrowser(browser: BrowserPlatform) {
  return /Android|Mobile/i.test(browser.userAgent) || isAppleMobile(browser);
}
