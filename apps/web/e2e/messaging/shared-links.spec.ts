import { isolateContext, post, test, visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { expect, type Page } from "@playwright/test";

/** Keeps URL-derived link names: a title fetched from the public site would replace them. */
async function withoutFetchedTitles(page: Page) {
  isolateContext(page);
  await page.route("**/api/v1/links/metadata", (route) =>
    route.fulfill({ json: { success: true, data: { title: null } } }),
  );
}

test("a task's shared links preserve discussion context and open the exact source", async ({
  account,
  client,
}) => {
  const work = await project(account);
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    action: "createTask",
    organizationId: account.organizationId,
    projectEntityId: work.entityId,
    title: "Review shared design",
    description: "https://github.com/acme/work/issues/7",
  });
  const discussion = await post<{ conversationId: string }>(account, "context/discussion", {
    organizationId: account.organizationId,
    entityId: task.id,
  });
  const source = await post<{ id: string }>(account, "messaging/messages", {
    conversationId: discussion.conversationId,
    body: "https://www.reddit.com/r/acme/comments/abc/task",
  });
  const user = await client(account);
  const { page } = user;
  await withoutFetchedTitles(page);
  await visit(user, undefined, "/tasks", { projectId: work.entityId, taskId: task.id });
  const detail = page.getByRole("region", { name: "Task details", exact: true });
  await expect(
    detail.getByRole("link", { name: "acme/work · Issue #7", exact: true }),
  ).toBeVisible();
  await detail.getByRole("button", { name: "Shared links", exact: true }).click();
  const links = page.getByRole("dialog", { name: "Shared links", exact: true });
  await expect(links.getByRole("link", { name: "Reddit", exact: true })).toBeVisible();
  await links.getByRole("button", { name: "Jump to message", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`messageId=${source.id}`));
  await expect(
    page
      .getByRole("complementary", { name: "Thread", exact: true })
      .getByRole("article")
      .filter({ hasText: "Reddit · www.reddit.com" }),
  ).toBeVisible();
});
