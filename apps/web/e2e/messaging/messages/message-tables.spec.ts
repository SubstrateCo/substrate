import { conversation, post, test, visit } from "../../test-support/fixtures";
import { project } from "../../test-support/tasks";
import { expect, type Locator, type Page } from "@playwright/test";

const titles = [
  "Keep agent working indicators visible while the thread pane reloads messages",
  "Restore unread counts after reconnecting the realtime messages channel",
  "Show release notes for desktop updates installed from the background updater",
  "Preserve draft attachments when switching between conversations quickly",
  "Stop duplicate notifications for owner approvals answered on another device",
];
const finding =
  "Verified in the installed build: the working state stays visible, the messages reload in order, and no duplicate rows appear after the pane refreshes.";

async function expectReadableTable(page: Page, markdown: Locator) {
  const region = markdown.getByRole("region", { name: "Message table", exact: true }).first();
  await expect(region).toBeVisible();
  const findings = region.locator("tbody td:nth-child(3)");
  await expect(findings).toHaveCount(titles.length);
  for (const cell of await findings.all())
    expect((await cell.boundingBox())!.width, "Finding column width").toBeGreaterThanOrEqual(128);
  expect(await markdown.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
    true,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  for (const title of titles) await expect(region.getByRole("link", { name: title })).toBeVisible();
}

test("message tables keep every column readable in narrow and wide panes", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  const tasks = await Promise.all(
    titles.map((title) =>
      post<{ id: string }>(actors.sender, "tasks/mutations", {
        organizationId: actors.sender.organizationId,
        action: "createTask",
        projectEntityId: created.entityId,
        title,
      }),
    ),
  );
  const rows = tasks.map((task) => `| @[task:${task.id}] | Todo → Done | ${finding} |`);
  const body = [
    "Release summary:",
    "",
    "| Ticket | Previous → Current | Finding |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "| Plain | Table |",
    "| --- | --- |",
    "| short | cells |",
  ].join("\n");
  const channel = await conversation(actors.sender);
  const root = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Release audit",
  });
  await post(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    threadId: root.id,
    body,
  });
  const sender = await client(actors.sender);
  await sender.page.setViewportSize({ width: 2400, height: 1000 });
  await visit(sender, channel.id);
  const timeline = sender.page.getByRole("log", { name: "Messages", exact: true });
  await timeline.getByRole("button", { name: "Reply in thread", exact: true }).click();
  const thread = sender.page.getByRole("complementary", { name: "Thread", exact: true });
  const markdown = thread
    .locator("[data-slot=message-markdown]")
    .filter({ hasText: "Release summary:" });
  for (const width of [2400, 1440, 1024, 640]) {
    await sender.page.setViewportSize({ width, height: 1000 });
    await expectReadableTable(sender.page, markdown);
  }
  const plain = markdown.getByRole("region", { name: "Message table", exact: true }).nth(1);
  await expect(plain.getByRole("cell", { name: "short", exact: true })).toBeVisible();
  await expect(markdown.getByText("Release summary:", { exact: true })).toBeVisible();
});
