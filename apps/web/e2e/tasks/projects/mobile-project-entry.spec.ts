import { coreAppIds } from "@substrate/contracts/apps";

import { post, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { test } from "../../test-support/workspace-fixtures";
import { expect } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("phone Tasks entry lists projects instead of reopening the last project", async ({
  account,
  client,
}) => {
  const enabled = await account.request.patch("/api/v1/organizations/apps", {
    data: { organizationId: account.organizationId, enabledApps: [...coreAppIds, "tasks"] },
  });
  expect(enabled.ok()).toBe(true);
  const projects = [];
  for (const name of ["Product launch", "Customer research"]) {
    projects.push(
      await post<{ id: string }>(account, "tasks/mutations", {
        organizationId: account.organizationId,
        action: "createProject",
        name,
      }),
    );
  }
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tasks", { projectId: projects[0]!.id });
  await expect(page.getByRole("heading", { name: "Product launch", exact: true })).toBeVisible();
  await visit(user, undefined, "/tasks");
  const directory = page.getByRole("complementary", { name: "Projects", exact: true });
  await expect(directory).toBeVisible();
  await expect(directory.getByRole("link", { name: "Product launch", exact: true })).toBeVisible();
  await expect(
    directory.getByRole("link", { name: "Customer research", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.has("projectId")).toBe(false);
  await captureScreenshot(page, "mobile-tasks-project-directory", { fullPage: false });
  const search = directory.getByRole("searchbox", { name: "Search projects", exact: true });
  await search.fill("customer");
  await directory.getByRole("link", { name: "Customer research", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Customer research", exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("projectId")).toBe(projects[1]!.id);
  await page.getByRole("button", { name: "Back to projects", exact: true }).click();
  await expect(search).toHaveValue("customer");
  await expect(
    directory.getByRole("link", { name: "Customer research", exact: true }),
  ).toBeVisible();
  await expect(directory.getByRole("link", { name: "Product launch", exact: true })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("projectId")).toBe(false);
});
