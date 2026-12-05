import { isolateContext, test, visit } from "../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../test-support/screenshots";
import { expect } from "@playwright/test";

declare global {
  interface Window {
    settingsCaptureRequests: number;
    settingsTestStreams: MediaStream[];
  }
}

test.use({
  viewport: { width: 1440, height: 1080 },
  launchOptions: {
    channel: "chromium",
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

test("audio and video settings save without starting capture, and blocked capture and unsupported output give clear guidance", async ({
  account,
  client,
}) => {
  const theme = "light";
  await test.step("audio and video settings save without starting capture", async () => {
    const user = await client(account);
    const { page } = user;
    isolateContext(page);
    await page.context().grantPermissions(["microphone", "camera"]);
    await page.addInitScript((selectedTheme) => {
      localStorage.setItem("substrate-theme", selectedTheme);
      const capture = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      let requests = 0;
      window.settingsTestStreams = [];
      navigator.mediaDevices.getUserMedia = (constraints) => {
        requests++;
        return capture(constraints).then((stream) => {
          window.settingsTestStreams.push(stream);
          return stream;
        });
      };
      Object.defineProperty(window, "settingsCaptureRequests", { get: () => requests });
    }, theme);
    await visit(user, undefined, "/settings/user/media");
    await expect(page.getByRole("heading", { name: "Audio & video", exact: true })).toBeVisible();
    for (const name of ["Microphone", "Speaker", "Camera"])
      await expect(page.getByRole("combobox", { name, exact: true })).toHaveText("System default");
    await expect(
      page.getByText("No devices listed. Connect a device and allow access with a test."),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    expect(await page.evaluate(() => window.settingsCaptureRequests)).toBe(0);
    await captureScreenshot(page, `settings-audio-video-${theme}`);

    const suppression = page.getByRole("switch", { name: "Noise suppression", exact: true });
    await expect(suppression).toBeChecked();
    await suppression.click();
    await page.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(suppression).toBeChecked();
    await suppression.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.reload();
    await expect(suppression).not.toBeChecked();
    expect(await page.evaluate(() => window.settingsCaptureRequests)).toBe(0);

    await page.getByRole("button", { name: "Test microphone", exact: true }).click();
    await expect(page.getByRole("progressbar", { name: "Microphone level" })).toBeVisible();
    await expect
      .poll(async () =>
        Number(
          await page
            .getByRole("progressbar", { name: "Microphone level" })
            .getAttribute("aria-valuenow"),
        ),
      )
      .toBeGreaterThan(0);
    await captureScreenshot(page, `settings-audio-video-${theme}-microphone-synthetic`);
    expect(await page.evaluate(() => window.settingsCaptureRequests)).toBe(1);
    await page.getByRole("button", { name: "Stop microphone test", exact: true }).click();
    await expect(page.getByRole("progressbar", { name: "Microphone level" })).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window.settingsTestStreams[0]!.getTracks().every((track) => track.readyState === "ended"),
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "Test speaker", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Stop speaker test", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Test speaker", exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.settingsCaptureRequests)).toBe(1);
    await page.getByRole("button", { name: "Preview camera", exact: true }).click();
    await expect(page.getByLabel("Camera preview", { exact: true })).toBeVisible();
    await expect
      .poll(async () =>
        page
          .getByLabel("Camera preview", { exact: true })
          .evaluate((element: HTMLVideoElement) => element.readyState),
      )
      .toBeGreaterThanOrEqual(2);
    if (capturingScreenshots) {
      await page.setViewportSize({ width: 1440, height: 1280 });
      await captureScreenshot(page, `settings-audio-video-${theme}-camera-synthetic`);
    }
    await page.getByRole("button", { name: "Stop preview", exact: true }).click();
    await expect(page.getByLabel("Camera preview", { exact: true })).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window.settingsTestStreams[1]!.getTracks().every((track) => track.readyState === "ended"),
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "Preview camera", exact: true }).click();
    await expect(page.getByLabel("Camera preview", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Profile", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Profile", exact: true })).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.settingsTestStreams[2]!.getTracks().every((track) => track.readyState === "ended"),
      ),
    ).toBe(true);
  });

  await test.step("blocked capture and unsupported output give clear settings guidance", async () => {
    const user = await client(account);
    const { page } = user;
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Denied", "NotAllowedError");
      };
      Object.defineProperty(HTMLMediaElement.prototype, "setSinkId", {
        value: undefined,
        configurable: true,
      });
    });
    await visit(user, undefined, "/settings/user/media");
    await expect(page.getByRole("combobox", { name: "Speaker", exact: true })).toBeDisabled();
    await expect(
      page.getByText("This app uses your system output. Change it in your system sound settings."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Test microphone", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText(/Permission is blocked.*restart the app/);
    await expect(page.getByRole("button", { name: "Test microphone", exact: true })).toBeVisible();
  });
});
