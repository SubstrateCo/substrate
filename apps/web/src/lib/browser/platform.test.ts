import { isAppleMobile, isMobileBrowser } from "./platform";
import { expect, test } from "bun:test";

test.each([
  ["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", 5, true, true],
  ["iPad", "Mozilla/5.0 (iPad; CPU OS 18_0)", 5, true, true],
  ["iPod", "Mozilla/5.0 (iPod touch; CPU iPhone OS 18_0)", 5, true, true],
  ["iPad in desktop mode", "Mozilla/5.0 (Macintosh; Intel Mac OS X)", 5, true, true],
  ["Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X)", 0, false, false],
  ["Android tablet", "Mozilla/5.0 (Linux; Android 15)", 5, false, true],
  ["Windows touch screen", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10, false, false],
  ["Linux desktop", "Mozilla/5.0 (X11; Linux x86_64)", 0, false, false],
  ["other mobile browser", "Mozilla/5.0 Mobile", 1, false, true],
] as const)("%s platform detection", (_, userAgent, maxTouchPoints, apple, mobile) => {
  const browser = { userAgent, maxTouchPoints };
  expect(isAppleMobile(browser)).toBe(apple);
  expect(isMobileBrowser(browser)).toBe(mobile);
});
