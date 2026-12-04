import {
  addAgent,
  callTool,
  createAgent,
  finishTurn,
  startTurn,
} from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect, type Locator } from "@playwright/test";

async function expectUnbrokenControls(row: Locator) {
  const status = row.getByRole("button", { name: /^Working ·/ });
  const label = status.getByText(/^Working ·/);
  const stop = row.getByRole("button", { name: "Stop run", exact: true });
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(stop).toBeInViewport({ ratio: 1 });
  expect(
    await label.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length;
    }),
    "working label and elapsed time stay on one line",
  ).toBe(1);
  const labelBounds = (await label.boundingBox())!;
  const stopBounds = (await stop.boundingBox())!;
  const rowBounds = (await row.boundingBox())!;
  expect(
    Math.abs(labelBounds.y + labelBounds.height / 2 - stopBounds.y - stopBounds.height / 2),
    "stop stays on the same line as the status",
  ).toBeLessThanOrEqual(2);
  expect(stopBounds.x).toBeGreaterThanOrEqual(labelBounds.x + labelBounds.width);
  expect(stopBounds.x + stopBounds.width).toBeLessThanOrEqual(rowBounds.x + rowBounds.width);
}

for (const width of [390, 1440]) {
  test(`work controls stay together with a long author in a narrow thread at ${width}px`, async ({
    account,
    client,
  }) => {
    test.setTimeout(30_000);
    const name = "Alexandria release coordination assistant";
    const agent = await createAgent(account, name);
    const channel = await conversation(account);
    await addAgent(account, channel.id, agent.id);
    const root = await post<{ id: string }>(account, "messaging/messages", {
      conversationId: channel.id,
      body: "Review the launch plan in this thread.",
    });
    const turn = await startTurn(account, agent, channel.id, root);
    const user = await client(account);
    const { page } = user;
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.clock.setFixedTime(new Date(Date.now() + 52_000));
    await visit(user, channel.id, "/messages", { messageId: root.id, threadId: root.id });
    const thread = page.getByRole("complementary", { name: "Thread", exact: true });
    await expect(thread).toBeVisible();
    if (width > 768) {
      const handle = page.getByRole("separator", { name: "Resize thread", exact: true });
      const bounds = (await handle.boundingBox())!;
      const pane = (await thread.boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds.x + pane.width - 340, bounds.y + bounds.height / 2, {
        steps: 10,
      });
      await page.mouse.up();
      expect((await thread.boundingBox())!.width).toBeLessThanOrEqual(360);
    }
    const pending = thread.getByRole("region", { name: `${name} reply`, exact: true });
    await expectUnbrokenControls(pending);
    await captureScreenshot(page, `work-status-narrow-${width}-pending-light`, { fullPage: false });
    await callTool(account, turn, "reply", {
      body: "I am checking the launch risks.",
      to: { conversationId: channel.id, threadId: root.id },
    });
    const published = thread
      .getByRole("article")
      .filter({ hasText: "I am checking the launch risks." });
    await page.emulateMedia({ colorScheme: "dark" });
    await expectUnbrokenControls(published);
    await captureScreenshot(page, `work-status-narrow-${width}-published-dark`, {
      fullPage: false,
    });
    const log = thread.getByRole("log", { name: "Messages", exact: true });
    expect(
      await log.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
    await published.getByRole("button", { name: "Stop run", exact: true }).click();
    await expect(published.getByRole("button", { name: "Stop run", exact: true })).toBeDisabled();
    await finishTurn(account, turn, { status: "cancelled", interruption: "stop" });
    await expect(published.getByRole("button", { name: /^Stopped/ })).toBeVisible();
  });
}
