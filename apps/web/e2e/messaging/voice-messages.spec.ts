import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";

import { conversation, isolateContext, test, visit } from "../test-support/fixtures";
import { syntheticMicrophone } from "../test-support/voice-recording";
import { expect } from "@playwright/test";

test("a browser voice recording remains an unsent attachment until Send, then persists for another reader", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const sender = await client(actors.sender);
  const reader = await client(actors.member);
  await syntheticMicrophone(sender.page);
  await visit(sender, channel.id);
  await visit(reader, channel.id);
  const zone = sender.page.getByRole("region", { name: "Message attachments", exact: true });
  await zone.getByRole("button", { name: "Record voice note" }).click();
  await expect(zone.getByRole("status").filter({ hasText: "Recording" })).toBeVisible();
  await expect(zone.locator("canvas")).toHaveCount(0);
  await sender.page.waitForFunction(() => window.voiceChunkReady);
  await zone.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
  await expect
    .poll(() => zone.locator("audio").evaluate((audio: HTMLAudioElement) => audio.readyState))
    .toBeGreaterThanOrEqual(1);
  await zone.getByRole("button", { name: "Playback speed 1×" }).click();
  await sender.page.getByRole("menuitemradio", { name: "1.5×", exact: true }).click();
  expect(
    await zone.locator("audio").evaluate((audio: HTMLAudioElement) => audio.playbackRate),
  ).toBe(1.5);
  await expect(reader.page.getByRole("region", { name: /^Audio attachment/ })).toHaveCount(0);
  await zone.getByRole("button", { name: "Send", exact: true }).click();
  await expect(reader.page.getByRole("region", { name: /^Audio attachment/ })).toBeVisible();
  await sender.page.reload();
  await expect(sender.page.getByRole("region", { name: /^Audio attachment/ })).toBeVisible();
  await expect(zone.getByRole("list", { name: "Selected attachments" })).toHaveCount(0);
});

test("a transcript updates the original audio for other devices without sending a second message", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const sender = await client(actors.sender);
  const reader = await client(actors.member);
  isolateContext(sender.page);
  await sender.page.addInitScript(() => {
    const bridge: DictationAPI = {
      get: async () => ({
        installed: true,
        enabled: true,
        phase: "idle",
        operation: null,
        error: null,
      }),
      setEnabled: async () => ({
        installed: true,
        enabled: true,
        phase: "idle",
        operation: null,
        error: null,
      }),
      start: async () => {},
      finish: async () => "",
      cancel: async () => {},
      onChange: () => () => {},
      transcribe: async ({ audio }) => {
        if (String.fromCharCode(...audio.slice(0, 4)) !== "RIFF")
          throw new Error("Expected WAV input");
        return "Let’s move the design review to Thursday. I’ll share the updated notes before the meeting.";
      },
    };
    Object.defineProperty(window, "substrateDictation", { value: bridge });
  });
  await visit(sender, channel.id);
  await visit(reader, channel.id);
  // A valid PCM file exercises decoding and the local provider boundary without a real microphone.
  const wav = Buffer.alloc(44 + 16000 * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  const zone = sender.page.getByRole("region", { name: "Message attachments", exact: true });
  await zone
    .getByLabel("Choose attachment files")
    .setInputFiles({ name: "Voice note review.wav", mimeType: "audio/wav", buffer: wav });
  await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
  await zone.getByRole("button", { name: "Send", exact: true }).click();
  const audio = sender.page.getByRole("region", { name: /^Audio attachment/ });
  await audio.getByRole("button", { name: "Audio actions" }).click();
  await sender.page.getByRole("menuitem", { name: "Transcribe", exact: true }).click();
  const started = sender.page.waitForResponse(
    (response) =>
      response.url().endsWith("/messages/transcription") && response.request().method() === "POST",
  );
  await sender.page.getByRole("menuitem", { name: "Hex · Local" }).click();
  expect(await (await started).json()).toMatchObject({ success: true, data: { started: true } });
  const transcript =
    "Let’s move the design review to Thursday. I’ll share the updated notes before the meeting.";
  await expect(reader.page.getByText(transcript, { exact: true })).toBeVisible();
  await expect(reader.page.getByRole("article")).toHaveCount(1);
  await expect(reader.page.getByText("Edited", { exact: true })).toHaveCount(0);
  await reader.page.reload();
  await expect(reader.page.getByText(transcript, { exact: true })).toBeVisible();
});
