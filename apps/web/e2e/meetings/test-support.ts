import { isolateContext, post, type Actor } from "../test-support/fixtures";
import { expect, type Locator, type Page } from "@playwright/test";

export async function meetingChannel(actor: Actor, members: Actor[] = [], name = "Product review") {
  return post<{ id: string; name: string }>(actor, "messaging/conversations", {
    kind: "channel",
    name,
    private: true,
    emails: members.map((member) => member.email),
  });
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
