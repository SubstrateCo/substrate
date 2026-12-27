import { conversation, test, visit } from "../../test-support/fixtures";
import { solidPng } from "../seed-messages";
import { expect } from "@playwright/test";

test.use({ reducedMotion: "reduce" });

test("deleting a message closes another reader's open image viewer", async ({ actors, client }) => {
  const channel = await conversation(actors.sender, [actors.member.email]);
  const sender = await client(actors.sender);
  const member = await client(actors.member);
  await visit(sender, channel.id);
  await visit(member, channel.id);
  const png = await solidPng(sender.page, 800, 450, "#eef2f6");
  const zone = sender.page.getByRole("region", { name: "Message attachments", exact: true });
  await zone.getByLabel("Choose attachment files").setInputFiles({
    name: "launch-dashboard.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(zone.getByText("Ready to attach", { exact: true })).toBeVisible();
  await zone.getByRole("button", { name: "Send", exact: true }).click();
  const thumbnail = member.page.getByRole("button", {
    name: "Preview launch-dashboard.png",
    exact: true,
  });
  await thumbnail.click();
  const viewer = member.page.getByRole("dialog");
  await expect(
    viewer.getByRole("img", { name: "launch-dashboard.png", exact: true }),
  ).toBeVisible();
  const message = sender.page.getByRole("article");
  await message.getByRole("button", { name: "More message actions", exact: true }).click();
  await sender.page.getByRole("menuitem", { name: "Delete message", exact: true }).click();
  await sender.page
    .getByRole("dialog", { name: "Delete message?", exact: true })
    .getByRole("button", { name: "Delete message", exact: true })
    .click();
  await expect(viewer).toHaveCount(0);
  await expect(thumbnail).toHaveCount(0);
});
