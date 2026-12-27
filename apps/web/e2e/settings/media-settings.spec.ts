import { isolateContext, test, visit } from "../test-support/fixtures";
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

test("settings do not start capture, device tests release their tracks, and blocked capture restores its test control", async ({
  account,
  client,
}) => {
  await test.step("audio and video settings save without starting capture", async () => {
    const user = await client(account);
    const { page } = user;
    isolateContext(page);
    await page.context().grantPermissions(["microphone", "camera"]);
    await page.addInitScript(() => {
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
    });
    await visit(user, undefined, "/settings/user/media");
    await expect(page.getByRole("heading", { name: "Audio & video", exact: true })).toBeVisible();
    expect(await page.evaluate(() => window.settingsCaptureRequests)).toBe(0);

    const suppression = page.getByRole("switch", { name: "Noise suppression", exact: true });
    await suppression.click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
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

  await test.step("blocked capture gives guidance and restores its test control", async () => {
    const user = await client(account);
    const { page } = user;
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Denied", "NotAllowedError");
      };
    });
    await visit(user, undefined, "/settings/user/media");
    await page.getByRole("button", { name: "Test microphone", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText(/Permission is blocked.*restart the app/);
    await expect(page.getByRole("button", { name: "Test microphone", exact: true })).toBeVisible();
  });
});
