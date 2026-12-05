import type { TaskPriority, TaskStatus } from "@substrate/contracts/tasks";

import { post, test, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { project, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

function createTask(
  actor: Actor,
  projectEntityId: string,
  fields: {
    title: string;
    status?: TaskStatus;
    priority?: TaskPriority;
    parentTaskEntityId?: string;
  },
) {
  return post<{ id: string }>(actor, "tasks/mutations", {
    action: "createTask",
    organizationId: actor.organizationId,
    projectEntityId,
    ...fields,
  });
}

function archiveTask(actor: Actor, projectEntityId: string, taskEntityId: string) {
  return post(actor, "tasks/mutations", {
    action: "archiveTask",
    organizationId: actor.organizationId,
    projectEntityId,
    taskEntityId,
  });
}

test("archive a task from its details, find it under Archived, and restore it", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  const launch = await createTask(actors.sender, created.entityId, {
    title: "Draft launch announcement",
    status: "in_progress",
    priority: "high",
  });
  await createTask(actors.sender, created.entityId, {
    title: "Proofread announcement copy",
    parentTaskEntityId: launch.id,
  });
  await createTask(actors.sender, created.entityId, { title: "Review pricing page" });
  await createTask(actors.sender, created.entityId, {
    title: "Ship onboarding emails",
    status: "completed",
  });
  const old = await createTask(actors.sender, created.entityId, {
    title: "Retire the legacy signup flow",
    status: "canceled",
  });
  await archiveTask(actors.sender, created.entityId, old.id);

  const owner = await client(actors.sender);
  const { page } = owner;
  await visit(owner, undefined, "/tasks", { projectId: created.entityId });
  const list = page.getByRole("region", { name: "Project tasks", exact: true });
  await expect(list.getByRole("button", { name: /^In progress: Draft launch/ })).toBeVisible();
  await expect(list.getByRole("button", { name: /Retire the legacy signup flow/ })).toHaveCount(0);
  await captureScreenshot(page, "task-archive-01-task-list");

  await list.getByRole("button", { name: /^In progress: Draft launch/ }).click();
  const inspector = page.getByRole("region", { name: "Task details", exact: true });
  await inspector.getByRole("button", { name: "More actions", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Archive task", exact: true })).toBeVisible();
  await captureScreenshot(page, "task-archive-02-actions-menu", { fullPage: false });
  await page.getByRole("menuitem", { name: "Archive task", exact: true }).click();

  const notice = inspector.getByRole("status").filter({ hasText: "read-only" });
  await expect(notice).toContainText(/Archived by .+ on \w{3} \d{1,2}\. This task is read-only/);
  await expect(inspector.getByRole("button", { name: "Edit task", exact: true })).toHaveCount(0);
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Task archived" }),
  ).toBeVisible();
  await expect(list.getByRole("button", { name: /^In progress: Draft launch/ })).toHaveCount(0);
  // The open subtask stays in the list and still names its archived parent.
  await expect(
    list.getByRole("button", {
      name: /^Not started: Proofread announcement copy\s*, subtask of Draft launch announcement/,
    }),
  ).toBeVisible();
  await captureScreenshot(page, "task-archive-03-archived-task-details", { fullPage: false });

  await page.getByRole("tab", { name: "Archived", exact: true }).click();
  const archived = page.getByRole("region", { name: "Archived tasks", exact: true });
  await expect(archived.getByRole("button", { name: /^In progress: Draft launch/ })).toBeVisible();
  await expect(
    archived.getByRole("button", { name: /^Canceled: Retire the legacy/ }),
  ).toBeVisible();
  await captureScreenshot(page, "task-archive-04-archived-tab");

  await archived
    .getByRole("button", { name: "Restore Draft launch announcement", exact: true })
    .click();
  await expect(archived.getByRole("button", { name: /^In progress: Draft launch/ })).toHaveCount(0);
  await expect(
    page.locator("[data-sonner-toast]").filter({ hasText: "Task restored" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Tasks", exact: true }).click();
  await expect(list.getByRole("button", { name: /^In progress: Draft launch/ })).toBeVisible();
  await page.reload();
  await expect(list.getByRole("button", { name: /^In progress: Draft launch/ })).toBeVisible();
});

test("viewers read archived tasks without restore controls, and empty states say when every task is archived and when nothing is", async ({
  actors,
  client,
}) => {
  await test.step("viewers read archived tasks without restore controls", async () => {
    const created = await project(actors.sender);
    const task = await createTask(actors.sender, created.entityId, { title: "Old research notes" });
    await archiveTask(actors.sender, created.entityId, task.id);
    await share(actors.sender, created.entityId, actors.member.name, "view");

    const viewer = await client(actors.member);
    const { page } = viewer;
    await visit(viewer, undefined, "/tasks", { projectId: created.entityId, tab: "archived" });
    const archived = page.getByRole("region", { name: "Archived tasks", exact: true });
    await expect(
      archived.getByRole("button", { name: /^Not started: Old research/ }),
    ).toBeVisible();
    await expect(archived.getByRole("button", { name: /^Restore / })).toHaveCount(0);
    await archived.getByRole("button", { name: /^Not started: Old research/ }).click();
    const inspector = page.getByRole("region", { name: "Task details", exact: true });
    await expect(inspector.getByRole("status").filter({ hasText: "read-only" })).toBeVisible();
    await expect(inspector.getByRole("button", { name: "Restore task" })).toHaveCount(0);
    await expect.poll(() => new URL(page.url()).searchParams.get("tab")).toBe("archived");
  });

  await test.step("empty states say when every task is archived and when nothing is", async () => {
    const created = await project(actors.sender);
    const only = await createTask(actors.sender, created.entityId, { title: "Wrap up Q3 review" });
    await archiveTask(actors.sender, created.entityId, only.id);
    const empty = await project(actors.sender);

    const owner = await client(actors.sender);
    const { page } = owner;
    await visit(owner, undefined, "/tasks", { projectId: created.entityId });
    await expect(page.getByText("No active tasks", { exact: true })).toBeVisible();
    await expect(page.getByText("The only task in this project is archived.")).toBeVisible();
    await captureScreenshot(page, "task-archive-05-all-archived");

    await visit(owner, undefined, "/tasks", { projectId: empty.entityId, tab: "archived" });
    await expect(page.getByText("No archived tasks", { exact: true })).toBeVisible();
    await captureScreenshot(page, "task-archive-06-archived-empty");

    await page.setViewportSize({ width: 390, height: 844 });
    await visit(owner, undefined, "/tasks", { projectId: created.entityId, tab: "archived" });
    await expect(
      page
        .getByRole("region", { name: "Archived tasks", exact: true })
        .getByRole("button", { name: /^Not started: Wrap up Q3/ }),
    ).toBeVisible();
    await captureScreenshot(page, "task-archive-07-archived-tab-phone");
  });
});
