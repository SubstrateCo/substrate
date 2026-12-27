import { isolateContext, test, visit } from "../test-support/fixtures";
import { meetingChannel, openMeetingWindow } from "./test-support";
import { expect } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: ["--use-fake-device-for-media-stream=device-count=0"],
  },
});

test("prejoin reports native camera absence without attaching a video stream", async ({
  account,
  client,
}) => {
  const channel = await meetingChannel(account);
  const host = await client(account);
  isolateContext(host.page);
  await host.page.context().grantPermissions(["camera", "microphone"]);
  await visit(host, channel.id);
  const meeting = await openMeetingWindow(
    host.page,
    host.page.getByRole("button", { name: "Start video call", exact: true }),
  );
  await meeting.getByRole("button", { name: "Turn camera on", exact: true }).click();
  await expect(meeting.getByRole("alert")).toContainText(/not found|unavailable/i);
  await expect(meeting.getByText("Your camera is unavailable", { exact: true })).toBeVisible();
  await expect(meeting.locator("video")).toHaveCount(0);
  await meeting.getByRole("button", { name: "Device settings", exact: true }).click();
  const devices = meeting.getByRole("dialog", { name: "Device settings", exact: true });
  await devices.getByRole("combobox", { name: "Camera", exact: true }).click();
  await expect(meeting.getByRole("option", { name: "System default", exact: true })).toBeVisible();
  await expect(meeting.getByRole("option")).toHaveCount(1);
  await meeting.keyboard.press("Escape");
  await devices.getByRole("button", { name: "Done", exact: true }).click();
  await meeting.getByRole("button", { name: "Cancel", exact: true }).click();
});
