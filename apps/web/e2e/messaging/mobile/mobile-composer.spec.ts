import { conversation, conversationButton, test, visit } from "../../test-support/fixtures";
import { devices, expect, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function androidKeyboard(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setUserAgentOverride", {
    userAgent: devices["Pixel 7"]!.userAgent,
  });
  return session;
}

test("Send ends composition and the next word starts a fresh draft", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  const keyboard = await androidKeyboard(page);
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.tap();
  await keyboard.send("Input.insertText", { text: "Meet " });
  await keyboard.send("Input.imeSetComposition", {
    text: "tomorrow",
    selectionStart: 8,
    selectionEnd: 8,
  });
  await expect(editor).toHaveText("Meet tomorrow");
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(page.getByRole("article").filter({ hasText: "Meet tomorrow" })).toHaveCount(1);
  await expect(editor).toBeEmpty();
  await expect(editor).not.toBeFocused();
  await editor.tap();
  await keyboard.send("Input.insertText", { text: "Next" });
  await expect(editor).toHaveText("Next");
});

test("stopping dictation after Send does not restore the sent composition", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  const keyboard = await androidKeyboard(page);
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  const text = "This message was dictated";
  await editor.tap();
  await keyboard.send("Input.imeSetComposition", {
    text,
    selectionStart: text.length,
    selectionEnd: text.length,
  });
  await expect(editor).toHaveText(text);
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(page.getByRole("article").filter({ hasText: text })).toHaveCount(1);
  await expect(editor).toBeEmpty();

  // Model the keyboard committing its last transcript when dictation stops.
  await keyboard.send("Input.insertText", { text });
  await expect(editor).toBeEmpty();
});

test("Send includes the final dictation text committed when the phone editor loses focus", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Meet");
  await editor.evaluate((element) => {
    element.addEventListener(
      "blur",
      () => {
        setTimeout(() => {
          element.querySelector("p")!.textContent = "Meet tomorrow.";
          element.dispatchEvent(
            new InputEvent("input", { bubbles: true, inputType: "insertText" }),
          );
        }, 0);
      },
      { once: true },
    );
  });
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(page.getByRole("article").filter({ hasText: "Meet tomorrow." })).toHaveCount(1);
  await expect(editor).toBeEmpty();
  const response = await account.request.get("/api/v1/messaging/messages", {
    params: { organizationId: account.organizationId, conversationId: channel.id },
  });
  expect(response.ok()).toBe(true);
  const { data } = await response.json();
  expect(data.map((message: { body: string }) => message.body)).toEqual(["Meet tomorrow."]);
});

test("editing a corrected word does not blur or delete an extra character during Android backspace", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  const keyboard = await androidKeyboard(page);
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });
  await editor.fill("Meet there today");
  await editor.evaluate((element) => {
    element.addEventListener("blur", () => element.setAttribute("data-lost-focus", "true"));
  });
  await editor.tap({ position: { x: 80, y: 16 } });
  const caret = await editor.evaluate(() => window.getSelection()!.focusOffset);
  expect(caret).toBeGreaterThan(5);
  expect(caret).toBeLessThanOrEqual(10);
  await page.clock.install();
  await editor.evaluate((element) => {
    // An IME may consume Backspace while revising a suggestion without a DOM edit.
    element.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "deleteContentBackward",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.clock.runFor(100);
  await expect(editor).toHaveText("Meet there today");
  await editor.press("Backspace");
  await keyboard.send("Input.insertText", { text: "X" });
  const original = "Meet there today";
  await expect(editor).toHaveText(original.slice(0, caret - 1) + "X" + original.slice(caret));
  await expect(editor).not.toHaveAttribute("data-lost-focus", "true");
  await expect(editor).toBeFocused();
});

test("Back dismisses a photo preview before asking to discard a draft", async ({
  account,
  client,
}) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  await visit(user);
  await conversationButton(page, channel.name).tap();
  const zone = page.getByRole("region", { name: "Message attachments" });
  await zone.getByRole("textbox").fill("Still editing");
  const data = await page.evaluate(
    () => document.createElement("canvas").toDataURL().split(",")[1]!,
  );
  await zone.getByLabel("Choose attachment files").setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(data, "base64"),
  });
  await zone.getByRole("button", { name: "Preview photo.png" }).tap();
  await expect(page.getByRole("dialog", { name: "photo.png" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(0);
  await expect(zone.getByRole("textbox")).toHaveText("Still editing");
  await expect(page).toHaveURL(new RegExp(`conversationId=${channel.id}`));
  await page.goBack();
  await page.getByRole("button", { name: "Keep editing" }).tap();
  await zone.getByRole("button", { name: "Remove photo.png" }).tap();
  await page.goBack();
  await expect(conversationButton(page, channel.name)).toBeVisible();
});

test("replacing a previewed photo keeps the caption and sends only the replacement", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const sender = await client(actors.sender);
  const member = await client(actors.member);
  await visit(sender, channel.id);
  await visit(member, channel.id);
  const { page } = sender;
  const zone = page.getByRole("region", { name: "Message attachments" });
  const editor = zone.getByRole("textbox");
  await editor.fill("Here is the updated layout");
  async function attach(name: string, color: string) {
    const data = await page.evaluate((color) => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL().split(",")[1]!;
    }, color);
    await zone.getByRole("button", { name: "Attach files" }).tap();
    const picker = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Photos and videos" }).tap();
    await (
      await picker
    ).setFiles({ name, mimeType: "image/png", buffer: Buffer.from(data, "base64") });
    await expect(zone.getByText("Ready to attach")).toBeVisible();
  }
  await attach("draft.png", "red");
  await zone.getByRole("button", { name: "Preview draft.png" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
  await zone.getByRole("button", { name: "Remove draft.png" }).tap();
  await attach("final.png", "green");
  await zone.getByRole("button", { name: "Send", exact: true }).tap();
  const received = member.page
    .getByRole("article")
    .filter({ hasText: "Here is the updated layout" });
  await expect(received.getByRole("button", { name: "Preview final.png" })).toBeVisible();
  await expect(member.page.getByRole("button", { name: "Preview draft.png" })).toHaveCount(0);
});

test("Return inserts a new line and tapping Send posts once", async ({ account, client }) => {
  const channel = await conversation(account);
  const user = await client(account);
  const { page } = user;
  await visit(user, channel.id);
  const editor = page.getByRole("textbox", { name: /^Message / });

  await editor.fill("first line");
  await editor.press("Enter");

  await expect(editor.locator("p")).toHaveCount(2);
  await expect(page.getByRole("article")).toHaveCount(0);

  await editor.pressSequentially("second line");
  await page.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(editor).toBeEmpty();

  const response = await account.request.get("/api/v1/messaging/messages", {
    params: { organizationId: account.organizationId, conversationId: channel.id },
  });
  expect(response.ok()).toBe(true);
  const { data } = await response.json();
  expect(data.map((message: { body: string }) => message.body)).toEqual([
    "first line\nsecond line",
  ]);
});
