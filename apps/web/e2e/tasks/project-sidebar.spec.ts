import { visit } from "../test-support/fixtures";
import { project } from "../test-support/tasks";
import { test } from "../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test("a project group created on another device appears without losing the open project", async ({
  account,
  client,
}) => {
  const created = await project(account);
  const viewer = await client(account);
  await visit(viewer, undefined, "/tasks", { projectId: created.entityId });
  const { page } = viewer;
  const link = page.getByRole("link", { name: created.name, exact: true });
  await expect(link).toBeVisible();
  const response = await account.request.post("/api/v1/record-sidebar", {
    data: {
      organizationId: account.organizationId,
      entityType: "project",
      action: "create",
      name: "Priority projects",
      entityId: created.entityId,
    },
  });
  expect(response.ok()).toBe(true);
  await expect(page.getByText("Priority projects", { exact: true })).toBeVisible();
  await expect(link).toHaveAttribute("aria-current", "page");
});
