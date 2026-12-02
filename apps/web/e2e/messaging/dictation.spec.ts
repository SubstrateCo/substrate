import type { DictationAPI, DictationStatus } from "@substrate/contracts/desktop/dictation-ipc";

import { conversation, isolateContext, post, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { expect } from "@playwright/test";

test("desktop dictation inserts undoable text in messages and threads; web has no control", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Let's review the launch plan here.",
  });
  const sender = await client(actors.sender);
  const { page } = sender;
  await visit(sender, channel.id);
  await expect(page.getByRole("button", { name: "Dictate with Hex" })).toHaveCount(0);
  isolateContext(page);
  await page.addInitScript(() => {
    let status: DictationStatus = {
      installed: true,
      enabled: true,
      phase: "idle",
      operation: null,
      error: null,
    };
    const listeners = new Set<(value: DictationStatus) => void>();
    const change = (value: Partial<DictationStatus>) => {
      status = { ...status, ...value };
      for (const listener of listeners) listener(status);
    };
    const bridge: DictationAPI = {
      get: async () => status,
      setEnabled: async (enabled) => {
        change({ enabled });
        return status;
      },
      start: async ({ id }) => {
        change({ operation: id, phase: "recording" });
      },
      finish: async () => {
        change({ phase: "idle", operation: null });
        return "The launch plan is ready for review.";
      },
      cancel: async () => {
        change({ phase: "idle", operation: null });
      },
      onChange: (callback) => {
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
    };
    Object.defineProperty(window, "substrateDictation", { value: bridge });
  });
  await page.reload();
  const editor = page.getByRole("textbox", { name: /^Message / });
  const controls = editor.locator("xpath=ancestor::form");
  await editor.fill("Update: ");
  await editor.press("End");
  await controls.getByRole("button", { name: "Dictate with Hex" }).click();
  await expect(controls.getByText("Listening…")).toBeVisible();
  await controls.getByRole("button", { name: "Stop dictation" }).click();
  await expect(editor).toHaveText("Update: The launch plan is ready for review.");
  await editor.press("ControlOrMeta+z");
  await expect(editor).toHaveText("Update: ");
  await controls.getByRole("button", { name: "Dictate with Hex" }).click();
  await controls.getByRole("button", { name: "Cancel dictation" }).click();
  await expect(editor).toHaveText("Update: ");

  await page
    .getByRole("article")
    .filter({ hasText: "Let's review the launch plan here." })
    .getByRole("button", { name: "Reply in thread", exact: true })
    .click();
  const reply = page.getByRole("textbox", { name: "Reply in thread", exact: true });
  const threadControls = reply.locator("xpath=ancestor::form");
  await reply.click();
  await threadControls.getByRole("button", { name: "Dictate with Hex" }).click();
  await expect(controls.getByRole("button", { name: "Dictate with Hex" })).toBeDisabled();
  await captureScreenshot(page, "hex-dictation-message-and-thread");
  await threadControls.getByRole("button", { name: "Stop dictation" }).click();
  await expect(reply).toHaveText("The launch plan is ready for review.");
  await expect(editor).toHaveText("Update: ");
  await expect(
    page.getByRole("article").filter({ hasText: "The launch plan is ready for review." }),
  ).toHaveCount(0);
});
