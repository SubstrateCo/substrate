import { post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("phone app tabs do not change for conversations, threads, projects, or tasks", async ({
  actors,
  client,
}) => {
  const channel = await post<{ id: string }>(actors.sender, "messaging/conversations", {
    kind: "channel",
    name: "Stable navigation channel",
    private: false,
  });
  const message = await post<{ id: string }>(actors.sender, "messaging/messages", {
    conversationId: channel.id,
    body: "Open this thread without replacing an app tab.",
  });
  const project = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    organizationId: actors.sender.organizationId,
    action: "createProject",
    name: "Stable navigation project",
  });
  const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    organizationId: actors.sender.organizationId,
    action: "createTask",
    projectEntityId: project.id,
    title: "Stable navigation task",
  });
  const viewer = await client(actors.sender);
  const { page } = viewer;
  const nav = page.getByRole("navigation", { name: "Apps", exact: true });
  const expectStableTabs = async () => {
    await expect(nav.locator("a,button")).toHaveText([
      "Chat",
      "Agents",
      "Tasks",
      "Search",
      "Alerts",
      "Apps",
    ]);
  };
  await visit(viewer, channel.id);
  await expectStableTabs();
  await visit(viewer, channel.id, "/messages", { messageId: message.id });
  await expectStableTabs();
  await expect(nav.getByRole("link", { name: /^Chat(?:,|$)/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await visit(viewer, undefined, "/tasks", { projectId: project.id });
  await expectStableTabs();
  await visit(viewer, undefined, "/tasks", { projectId: project.id, taskId: task.id });
  const inspector = page.getByRole("dialog", { name: "Task", exact: true });
  await inspector.getByRole("button", { name: "Close task", exact: true }).tap();
  await expectStableTabs();
  await expect(nav.getByRole("link", { name: /^Tasks(?:,|$)/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.reload();
  await expectStableTabs();
});
