import { post, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect, type Locator, type Page } from "@playwright/test";

export const meetingThemes = ["light", "dark"] as const;
export type MeetingTheme = (typeof meetingThemes)[number];

export async function meetingChannel(actor: Actor, members: Actor[] = [], name = "Product review") {
  const channel = await post<{ id: string; name: string }>(actor, "messaging/conversations", {
    kind: "channel",
    name,
    private: true,
    emails: members.map((member) => member.email),
    shareHistory: true,
  });
  const enabled = await actor.request.post("/api/v1/meetings/channels/enable", {
    data: { organizationId: actor.organizationId, conversationId: channel.id },
  });
  expect(enabled.ok(), await enabled.text()).toBe(true);
  return channel;
}

export async function setMeetingTheme(page: Page, theme: MeetingTheme) {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  await page.addInitScript((chosen) => localStorage.setItem("substrate-theme", chosen), theme);
}

export async function enablePreview(page: Page) {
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
