import { conversation, conversationButton, test, visit } from "../../test-support/fixtures";
import { numbered, postAll } from "../seed-messages";
import { expect, type Locator } from "@playwright/test";

const distanceFromBottom = (log: Locator) =>
  log.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight);

test("switching conversations does not give the next conversation the previous one's scroll offset", async ({
  historyActors: actors,
  client,
}) => {
  test.setTimeout(60_000);
  const first = await conversation(actors.sender, [actors.member.email]);
  const second = await conversation(actors.sender, [actors.member.email]);
  await postAll(actors.sender, { conversationId: first.id }, numbered("First update", 0, 35));
  await postAll(actors.sender, { conversationId: second.id }, numbered("Second update", 0, 35));
  // The sender wrote every message, so nothing is unread and each conversation opens at its latest.
  const viewer = await client(actors.sender);
  await visit(viewer, first.id);
  const { page } = viewer;
  const log = page.getByRole("log", { name: "Messages", exact: true });
  await expect.poll(() => distanceFromBottom(log)).toBeLessThan(2);

  // Read history in the first conversation, then open the second from the sidebar.
  await log.evaluate((node) => {
    node.scrollTop = 120;
  });
  await expect(page.getByRole("button", { name: "Jump to latest", exact: true })).toBeVisible();
  await conversationButton(page, second.name).click();
  await expect(log.getByText("Second update 34", { exact: true })).toBeInViewport();
  await expect.poll(() => distanceFromBottom(log)).toBeLessThan(2);

  // Leave the second conversation while reading history, and come back to the first.
  await log.evaluate((node) => {
    node.scrollTop = 120;
  });
  await conversationButton(page, first.name).click();
  await expect(log.getByText("First update 34", { exact: true })).toBeInViewport();
  await expect.poll(() => distanceFromBottom(log)).toBeLessThan(2);

  // Back opens the second conversation at its latest, not at the offset it was left at.
  await page.goBack();
  await expect(log.getByText("Second update 34", { exact: true })).toBeInViewport();
  await expect.poll(() => distanceFromBottom(log)).toBeLessThan(2);
});
