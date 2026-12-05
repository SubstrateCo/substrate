import { result } from "../../../server/integration/test-support/api";
import { createCrm, readCrm } from "../../../server/integration/test-support/crm";
import { post, visit, type Actor } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { test } from "../test-support/workspace-fixtures";
import { expect, type Page } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true });

async function capturePhone(page: Page, name: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    `${name} does not overflow the browser viewport`,
  ).toBe(true);
  await captureScreenshot(page, name);
}

async function chooseSection(page: Page, navigation: string, section: string) {
  await page
    .getByRole("navigation", { name: navigation, exact: true })
    .getByRole("button")
    .first()
    .click();
  await page.getByRole("menuitem", { name: section, exact: true }).click();
}

async function captureSectionMenu(page: Page, navigation: string, name: string) {
  await page
    .getByRole("navigation", { name: navigation, exact: true })
    .getByRole("button")
    .first()
    .click();
  await expect(page.getByRole("menu")).toBeVisible();
  await capturePhone(page, name);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test("phone projects keep tasks near the top and support project tabs and task editing", async ({
  account,
  client,
}) => {
  const project = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createProject",
    name: "Customer launch",
    description: "Coordinate the launch, review the rollout plan, and agree on next steps.",
  });
  const task = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createTask",
    projectEntityId: project.id,
    title: "Review the rollout plan",
  });
  await post(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createProject",
    name: "Customer support",
  });
  const archived = await post<{ id: string }>(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "createProject",
    name: "Previous launch",
  });
  await post(account, "tasks/mutations", {
    organizationId: account.organizationId,
    action: "archiveProject",
    projectEntityId: archived.id,
  });
  const user = await client(account);
  const { page } = user;
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await visit(user, undefined, "/tasks", { projectId: project.id });
    const row = page.getByRole("button", { name: /^Not started: Review the rollout plan/ });
    await expect(row).toBeInViewport();
    expect((await row.boundingBox())!.y, "tasks start before the middle of the phone").toBeLessThan(
      300,
    );
    await capturePhone(page, `mobile-project-tasks-${width}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await captureSectionMenu(page, "Projects", "mobile-project-menu");
  await chooseSection(page, "Projects", "Previous launch (Archived)");
  await expect(page.getByRole("status").filter({ hasText: "read-only" })).toBeVisible();
  await capturePhone(page, "mobile-project-archived");
  await chooseSection(page, "Projects", "Customer support");
  await expect(page.getByRole("heading", { name: "Customer support", exact: true })).toBeAttached();
  await chooseSection(page, "Projects", "Customer launch");
  await expect(page.getByRole("heading", { name: "Customer launch", exact: true })).toBeAttached();
  // One bar names the project, switches projects, and holds the project's tools.
  const bar = page.getByRole("navigation", { name: "Projects", exact: true });
  await expect(bar.getByRole("button", { name: "Projects: Customer launch" })).toBeVisible();
  await expect(
    bar
      .getByRole("group", { name: "Project actions", exact: true })
      .getByRole("button", { name: "New task", exact: true }),
  ).toBeVisible();
  await chooseSection(page, "Projects", "New project");
  await expect(page.getByRole("dialog", { name: "New project", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-project-create");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Search tasks", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search tasks", exact: true }).fill("No matching task");
  await expect(
    page.getByRole("button", { name: /^Not started: Review the rollout plan/ }),
  ).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search tasks", exact: true }).fill("");
  await page.getByRole("searchbox", { name: "Search tasks", exact: true }).press("Escape");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Assignee", exact: true }).click();
  await page.getByRole("option", { name: "Unassigned", exact: true }).click();
  await expect(
    page.getByRole("group", { name: "Assignee is Unassigned", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Not started: Review the rollout plan/ }),
  ).toBeVisible();
  await capturePhone(page, "mobile-project-filtered");
  await page.getByRole("button", { name: "Remove Assignee filter", exact: true }).click();
  await page
    .getByRole("radiogroup", { name: "Task view", exact: true })
    .getByRole("radio", { name: "Board" })
    .click();
  await expect(page.getByText("Review the rollout plan", { exact: true })).toBeVisible();
  await capturePhone(page, "mobile-project-board");
  await page.getByRole("tab", { name: "Discussions", exact: true }).click();
  await expect(page.getByText("No discussions yet", { exact: true })).toBeVisible();
  await capturePhone(page, "mobile-project-discussions");
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await expect(page.getByLabel("Project name", { exact: true })).toHaveValue("Customer launch");
  await capturePhone(page, "mobile-project-settings");
  await page.getByRole("tab", { name: "Tasks", exact: true }).click();
  await page
    .getByRole("group", { name: "Project actions", exact: true })
    .getByRole("button", { name: "New task", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "New task", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-project-task-create");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await visit(user, undefined, "/tasks", { projectId: project.id, taskId: task.id });
  await expect(
    page.getByRole("heading", { name: "Review the rollout plan", exact: true }),
  ).toBeVisible();
  await capturePhone(page, "mobile-project-task-detail");
  await page.getByRole("button", { name: "Edit task", exact: true }).click();
  await expect(page.getByLabel("Task title", { exact: true })).toHaveValue(
    "Review the rollout plan",
  );
  await capturePhone(page, "mobile-project-task-edit");
});

async function seedCustomer(account: Actor) {
  const customer = await createCrm(account, { action: "createCompany", name: "Northstar Labs" });
  const contact = await createCrm(account, { action: "createContact", displayName: "Maya Chen" });
  await createCrm(account, {
    action: "setAffiliation",
    contactEntityId: contact.entityId,
    companyEntityId: customer.entityId,
    isPrimary: true,
  });
  const interaction = await createCrm(account, {
    action: "createInteraction",
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date().toISOString(),
    summary: "Reviewed the launch plan and agreed on next steps.",
  });
  return { customer, contact, interaction };
}

test("phone CRM and Contacts expose their collections, records, editors, and settings", async ({
  account,
  client,
}) => {
  const { customer } = await seedCustomer(account);
  const stages = await result<{ id: string }[]>(await readCrm(account, "pipeline"));
  const deal = await createCrm(account, {
    action: "createDeal",
    title: "Workspace rollout",
    companyEntityId: customer.entityId,
    stageId: stages[0]!.id,
  });
  const user = await client(account);
  const { page } = user;
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(user, undefined, "/crm", { section: "deals" });
  await expect(page.getByText("Workspace rollout", { exact: true })).toBeVisible();
  await capturePhone(page, "mobile-crm-pipeline");
  await captureSectionMenu(page, "CRM sections", "mobile-crm-section-menu");
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByText("Workspace rollout", { exact: true })).toBeVisible();
  await capturePhone(page, "mobile-crm-pipeline-320");
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("radiogroup", { name: "Deal view", exact: true })
    .getByRole("radio", { name: "List", exact: true })
    .click();
  await expect(page.getByRole("link", { name: "Workspace rollout", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-crm-deal-list");
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByRole("link", { name: "Workspace rollout", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-crm-deal-list-320");
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(user, undefined, "/crm", { section: "deals", recordId: deal.entityId });
  await expect(page.getByRole("heading", { name: "Workspace rollout", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-crm-deal-detail");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit deal", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-crm-deal-edit");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: "Close deal", exact: true }).click();
  await chooseSection(page, "CRM sections", "Settings");
  await expect(page.getByRole("heading", { name: "CRM settings", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Default currency", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Stage 1 name", exact: true })).toHaveValue(
    "Qualification",
  );
  await capturePhone(page, "mobile-crm-settings");
  await visit(user, undefined, "/contacts", { section: "companies" });
  await expect(page.getByRole("link", { name: "Northstar Labs", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-contacts-companies");
  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByRole("link", { name: "Northstar Labs", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-contacts-companies-320");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "New company", exact: true }).first().click();
  await expect(page.getByRole("dialog", { name: "New company", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-contacts-company-create");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await visit(user, undefined, "/contacts", { section: "companies", recordId: customer.entityId });
  await expect(page.getByRole("heading", { name: "Northstar Labs", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-contacts-company-detail");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit company", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-contacts-company-edit");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("phone Interactions expose their views, profiles, records and editors", async ({
  account,
  client,
}) => {
  const { customer, contact, interaction } = await seedCustomer(account);
  const user = await client(account);
  const { page } = user;
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(user, undefined, "/interactions", {
    section: "dashboard",
    loggedBy: "anyone",
  });
  for (const [section, title, destination] of [
    ["dashboard", "Interaction dashboard", "Dashboard"],
    ["timeline", "Interaction timeline", "Timeline"],
    ["people", "People", "People"],
    ["companies", "Companies", "Companies"],
  ] as const) {
    await chooseSection(page, "Interactions views", destination);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    const ready = {
      dashboard: page.getByText("Logged interactions", { exact: true }),
      timeline: page.getByText("Reviewed the launch plan and agreed on next steps.", {
        exact: true,
      }),
      people: page.getByRole("link", { name: "Maya Chen", exact: true }),
      companies: page.getByRole("link", { name: "Northstar Labs", exact: true }),
    }[section];
    await expect(ready).toBeVisible();
    await capturePhone(page, `mobile-interactions-${section}`);
    if (section === "dashboard")
      await captureSectionMenu(page, "Interactions views", "mobile-interactions-section-menu");
    await page.setViewportSize({ width: 320, height: 844 });
    await expect(ready).toBeVisible();
    if (section === "people" || section === "companies") {
      expect(
        (await ready.boundingBox())!.y,
        "directory records start near the top of the phone",
      ).toBeLessThan(300);
    }
    await capturePhone(page, `mobile-interactions-${section}-320`);
    await page.setViewportSize({ width: 390, height: 844 });
  }
  for (const [section, profileId, title] of [
    ["person", contact.entityId, "Maya Chen"],
    ["company", customer.entityId, "Northstar Labs"],
  ] as const) {
    await visit(user, undefined, "/interactions", { section, profileId, days: "all" });
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(
      page.getByText("Reviewed the launch plan and agreed on next steps.", { exact: true }),
    ).toBeVisible();
    await capturePhone(page, `mobile-interactions-${section}-activity`);
    await page.getByRole("tab", { name: "Relationship map", exact: true }).click();
    await expect(page.getByText("Affiliation", { exact: true })).toBeVisible();
    await capturePhone(page, `mobile-interactions-${section}-map`);
  }
  await visit(user, undefined, "/interactions", {
    section: "timeline",
    recordId: interaction.entityId,
    days: "all",
  });
  await expect(page.getByRole("dialog", { name: "Interaction", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-interaction-detail");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit interaction", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-interaction-edit");
  await visit(user, undefined, "/interactions", { section: "people", days: "all" });
  await page.getByRole("button", { name: "New interaction", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "New interaction", exact: true })).toBeVisible();
  await capturePhone(page, "mobile-interaction-create");
});
