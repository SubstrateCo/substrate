import { coreAppIds } from "@substrate/contracts/apps";

import { post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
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
  await expect(
    page.getByRole("button", { name: "Projects: Product launch", exact: true }),
  ).toBeVisible();
  await visit(user, undefined, "/tasks");
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    const directory = page.getByRole("region", { name: "Choose a project", exact: true });
    await expect(directory).toBeVisible();
    await expect(
      directory.getByRole("link", { name: "Product launch", exact: true }),
    ).toBeVisible();
    await expect(
      directory.getByRole("link", { name: "Customer research", exact: true }),
    ).toBeVisible();
    expect(new URL(page.url()).searchParams.has("projectId")).toBe(false);
    await captureScreenshot(page, `mobile-tasks-project-directory-${theme}`, { fullPage: false });
  }
  await page
    .getByRole("region", { name: "Choose a project" })
    .getByRole("link", { name: "Customer research", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Projects: Customer research", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("projectId")).toBe(projects[1]!.id);
  await visit(user, undefined, "/tasks");
  await expect(page.getByRole("region", { name: "Choose a project" })).toBeVisible();
});
