import { isolateContext, post, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect, type Locator, type Page } from "@playwright/test";

const meetingThemes = ["light", "dark"] as const;
export type MeetingTheme = (typeof meetingThemes)[number];

/**
 * Media and layout do not depend on the theme, so a normal run uses one theme per spec. Specs
 * alternate between light and dark, so `captureMeetingScreen` asserts both theme classes. Review
 * captures need every state in both themes, so a capture run repeats each spec per theme.
 */
export function reviewThemes(theme: MeetingTheme): readonly MeetingTheme[] {
  return process.env.E2E_CAPTURE_SCREENSHOTS || process.env.E2E_SCREENSHOTS_DIR
    ? meetingThemes
    : [theme];
}

/**
 * Chromium arguments for specs that send real media through the local SFU. The SFU advertises
 * only `127.0.0.1`, and Chromium gathers no loopback candidates by default. Windows rejects a send
 * from a LAN-bound socket to loopback, so ICE fails there without the loopback switch.
 */
export const realMediaBrowserArgs = [
  "--use-fake-device-for-media-stream",
  "--autoplay-policy=no-user-gesture-required",
  "--allow-loopback-in-peer-connection",
];

export async function meetingChannel(actor: Actor, members: Actor[] = [], name = "Product review") {
  return post<{ id: string; name: string }>(actor, "messaging/conversations", {
    kind: "channel",
    name,
    private: true,
    emails: members.map((member) => member.email),
  });
}

export async function setMeetingTheme(page: Page, theme: MeetingTheme) {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.addInitScript((chosen) => localStorage.setItem("substrate-theme", chosen), theme);
}

/**
 * Clicks a control that opens the meeting window and returns that window. The call runs there, so
 * the context is closed after the test instead of returning to the pool with a live call.
 */
export async function openMeetingWindow(page: Page, trigger: Locator) {
  isolateContext(page);
  // An incoming notice may already have opened the named window.
  const existing = page
    .context()
    .pages()
    .find((item) => new URL(item.url()).pathname === "/meeting");
  if (existing) return existing;
  const meeting = page.waitForEvent("popup");
  // Opening the window can replace the header trigger before Playwright finishes its click.
  return Promise.race([meeting, trigger.click().then(() => meeting)]);
}

export async function enablePreview(page: Page) {
  // A meeting window that just opened may still be loading the preview.
  await expect(page.getByRole("group", { name: "Preview controls", exact: true })).toBeVisible();
  const camera = page.getByRole("button", { name: "Turn camera on", exact: true });
  if (await camera.count()) await camera.click();
  const microphone = page.getByRole("button", { name: "Unmute microphone", exact: true });
  if (await microphone.count()) await microphone.click();
  await expect(page.getByRole("button", { name: "Turn camera off", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Mute microphone", exact: true })).toBeVisible();
}

export async function expectMeetingControlsInView(room: Locator) {
  const controls = room.getByRole("group", { name: "Meeting controls", exact: true });
  await expect(controls).toBeInViewport({ ratio: 1 });
  await expect(controls.getByRole("button", { name: "Leave", exact: true })).toBeInViewport({
    ratio: 1,
  });
  expect(
    await room.evaluate((element) => element.scrollHeight <= element.clientHeight),
    "The meeting room fits its available height",
  ).toBe(true);
  const grid = room.locator('[aria-label="Meeting participants"]');
  expect(
    await grid.evaluate((element) => element.scrollHeight <= element.clientHeight),
    "The participant grid does not need vertical scrolling",
  ).toBe(true);
}

export async function expectStagedVideo(page: Page, portrait: boolean) {
  await expect
    .poll(
      () =>
        page.evaluate(
          (isPortrait) =>
            [...document.querySelectorAll("video")].some((video) => {
              if (!video.videoWidth || !video.videoHeight) return false;
              const bounds = video.getBoundingClientRect();
              return (
                video.videoHeight > video.videoWidth === isPortrait &&
                getComputedStyle(video).objectFit === "contain" &&
                bounds.width > 0 &&
                bounds.height > 0 &&
                bounds.left >= 0 &&
                bounds.top >= 0 &&
                bounds.right <= window.innerWidth &&
                bounds.bottom <= window.innerHeight
              );
            }),
          portrait,
        ),
      {
        message: `${portrait ? "Portrait" : "Widescreen"} screen video fits the stage without cropping`,
        timeout: 30_000,
      },
    )
    .toBe(true);
}

export async function captureMeetingScreen(page: Page, theme: MeetingTheme, state: string) {
  await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${theme}\\b`));
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${state} fits the renderer viewport`,
  ).toBe(true);
  await captureScreenshot(page, `meeting-${state}-${theme}`, { fullPage: false });
}
