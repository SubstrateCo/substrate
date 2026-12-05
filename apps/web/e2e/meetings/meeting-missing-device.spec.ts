import { isolateContext, test, visit } from "../test-support/fixtures";
import {
  captureMeetingScreen,
  meetingChannel,
  reviewThemes,
  setMeetingTheme,
} from "./test-support";
import { expect } from "@playwright/test";

test.use({
  channel: "chromium",
  launchOptions: {
    args: ["--use-fake-device-for-media-stream=device-count=0"],
  },
});

for (const theme of reviewThemes("light")) {
  test(`prejoin reports native camera absence with a synthetic device factory (${theme})`, async ({
    account,
    client,
  }) => {
    const channel = await meetingChannel(account);
    const host = await client(account);
    isolateContext(host.page);
    await host.page.context().grantPermissions(["camera", "microphone"]);
    await setMeetingTheme(host.page, theme);
    await visit(host, channel.id);
    const absence = await host.page.evaluate(async () => {
      const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(
        (device) => device.kind === "videoinput",
      ).length;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream.getTracks().forEach((track) => track.stop());
        return { cameras, captureError: null };
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
        return { cameras, captureError: error.name };
      }
    });
    await test.info().attach(`native-camera-absence-${theme}`, {
      body: JSON.stringify({
        source: "Chromium synthetic device factory: device-count=0",
        ...absence,
      }),
      contentType: "application/json",
    });
    expect(absence.cameras, "Native enumeration exposes no camera").toBe(0);
    expect(absence.captureError, "Native camera capture reports a missing device").toBe(
      "NotFoundError",
    );
    await host.page.getByRole("button", { name: "Start call", exact: true }).click();
    await host.page.getByRole("button", { name: "Turn camera on", exact: true }).click();
    await expect(host.page.getByRole("alert")).toContainText(/not found|unavailable/i);
    await expect(host.page.getByText("Your camera is unavailable", { exact: true })).toBeVisible();
    await expect(host.page.locator("video")).toHaveCount(0);
    await captureMeetingScreen(host.page, theme, "prejoin-missing-camera-synthetic-device-absence");
    await host.page.getByRole("button", { name: "Device settings", exact: true }).click();
    const devices = host.page.getByRole("dialog", { name: "Device settings", exact: true });
    await devices.getByRole("combobox", { name: "Camera", exact: true }).click();
    await expect(
      host.page.getByRole("option", { name: "System default", exact: true }),
    ).toBeVisible();
    await expect(host.page.getByRole("option")).toHaveCount(1);
    await captureMeetingScreen(
      host.page,
      theme,
      "device-settings-missing-camera-synthetic-device-absence",
    );
    await host.page.keyboard.press("Escape");
    await devices.getByRole("button", { name: "Done", exact: true }).click();
    await host.page.getByRole("button", { name: "Cancel", exact: true }).click();
  });
}
