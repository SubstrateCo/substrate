import { conversation, conversationButton, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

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

test("Return inserts a new line and tapping Send posts once without blurring the phone editor", async ({
  account,
  client,
}) => {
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
  await expect(editor).toBeFocused();

  const response = await account.request.get("/api/v1/messaging/messages", {
    params: { organizationId: account.organizationId, conversationId: channel.id },
  });
  expect(response.ok()).toBe(true);
  const { data } = await response.json();
  expect(data.map((message: { body: string }) => message.body)).toEqual([
    "first line\nsecond line",
  ]);
});
