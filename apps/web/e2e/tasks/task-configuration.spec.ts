import { test, visit } from "../test-support/fixtures";
import { detail, select } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("a fresh project needs no agent or configuration to create tasks and keep lifecycle changes", async ({
  account,
  client,
}) => {
  test.setTimeout(60_000);
  const user = await client(account);
  const { page } = user;
  await visit(user, undefined, "/tasks");
  await page
    .getByRole("complementary", { name: "Projects", exact: true })
    .getByRole("button", { name: "New project", exact: true })
    .click();
  const projectForm = page.getByRole("dialog", { name: "New project", exact: true });
  const projectName = `Zero setup ${crypto.randomUUID()}`;
  await projectForm.getByLabel("Project name", { exact: true }).fill(projectName);
  await projectForm.getByRole("button", { name: "Create project", exact: true }).click();
  await expect(page.getByRole("heading", { name: projectName, exact: true })).toBeVisible();
  await expect(page).toHaveURL(/projectId=/);
  const projectId = new URL(page.url()).searchParams.get("projectId")!;
  expect(
    (await detail(account, projectId)).actors.filter((actor) => actor.type === "agent"),
  ).toEqual([]);

  const taskForm = page.getByRole("dialog", { name: "New task", exact: true });
  await page
    .getByRole("group", { name: "Project actions", exact: true })
    .getByRole("button", { name: "New task", exact: true })
    .click();
  await expect(taskForm).toBeVisible();
  await expect(taskForm.getByRole("combobox", { name: /type/i })).toHaveCount(0);
  await taskForm.getByLabel("Task title", { exact: true }).fill("Title-only work");
  await taskForm.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(taskForm).toHaveCount(0);
  const sheet = page.getByRole("dialog", { name: "Task", exact: true });
  const inspector = sheet.getByRole("region", { name: "Task details", exact: true });
  await expect(
    inspector.getByRole("heading", { name: "Title-only work", exact: true }),
  ).toBeVisible();
  await expect(inspector.getByRole("combobox", { name: "Status", exact: true })).toHaveText(
    "Not started",
  );
  await sheet.getByRole("button", { name: "Close task", exact: true }).click();

  await page.getByRole("radio", { name: "Board", exact: true }).click();
  const board = page.getByRole("region", { name: "Task board", exact: true });
  await board.getByRole("button", { name: "Add task to In progress", exact: true }).click();
  await expect(taskForm).toBeVisible();
  await expect(taskForm.getByRole("combobox", { name: /type/i })).toHaveCount(0);
  await expect(taskForm.getByRole("combobox", { name: "Status", exact: true })).toHaveText(
    "In progress",
  );
  await taskForm.getByLabel("Task title", { exact: true }).fill("Work without setup");
  await taskForm.getByRole("button", { name: "Create task", exact: true }).click();
  await expect(taskForm).toHaveCount(0);
  await expect(
    inspector.getByRole("heading", { name: "Work without setup", exact: true }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        (await detail(account, projectId)).tasks.find((task) => task.title === "Work without setup")
          ?.status,
    )
    .toBe("in_progress");
  const taskId = new URL(page.url()).searchParams.get("taskId")!;
  await sheet.getByRole("button", { name: "Close task", exact: true }).click();
  const progressCard = board
    .getByRole("region", { name: "In progress", exact: true })
    .getByRole("link", { name: "Open Work without setup", exact: true });
  await expect(progressCard).toBeVisible();
  await progressCard.click();
  await expect(
    inspector.getByRole("heading", { name: "Work without setup", exact: true }),
  ).toBeVisible();

  for (const [step, label, status] of [
    ["review", "In review", "in_review"],
    ["complete", "Completed", "completed"],
    ["reopen", "In progress", "in_progress"],
    ["cancel", "Canceled", "canceled"],
    ["restore", "Not started", "not_started"],
  ] as const) {
    await test.step(`${step} without configuring a workflow`, async () => {
      await select(page, "Status", label);
      await expect(inspector.getByRole("combobox", { name: "Status", exact: true })).toHaveText(
        label,
      );
      await expect
        .poll(
          async () =>
            (await detail(account, projectId)).tasks.find((task) => task.entityId === taskId)
              ?.status,
        )
        .toBe(status);
    });
  }

  await page.reload();
  await expect(
    inspector.getByRole("heading", { name: "Work without setup", exact: true }),
  ).toBeVisible();
  await expect(inspector.getByRole("combobox", { name: "Status", exact: true })).toHaveText(
    "Not started",
  );
  await sheet.getByRole("button", { name: "Close task", exact: true }).click();
  await page.getByRole("radio", { name: "List", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Not started: Title-only work/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Not started: Work without setup/ })).toBeVisible();
});

test("published workflow, custom field, and rearranged layout stay attached to a task after reload", async ({
  account,
  client,
}) => {
  test.setTimeout(60_000);
  const user = await client(account);
  const { page } = user;
  const settingsSection = (name: string) =>
    page
      .getByRole("navigation", { name: "Project settings", exact: true })
      .getByRole("button", { name, exact: true });

  await visit(user, undefined, "/tasks");
  await page
    .getByRole("complementary", { name: "Projects", exact: true })
    .getByRole("button", { name: "New project", exact: true })
    .click();
  const projectForm = page.getByRole("dialog", { name: "New project", exact: true });
  const projectName = `Configured work ${crypto.randomUUID()}`;
  await projectForm.getByLabel("Project name", { exact: true }).fill(projectName);
  await projectForm.getByRole("button", { name: "Create project", exact: true }).click();
  await expect(page.getByRole("heading", { name: projectName, exact: true })).toBeVisible();
  const projectId = new URL(page.url()).searchParams.get("projectId")!;

  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await settingsSection("Workflows").click();
  await page.getByRole("button", { name: "New workflow", exact: true }).first().click();
  await page.getByLabel("Workflow name", { exact: true }).fill("Launch delivery");
  const canvas = page.getByRole("region", {
    name: "Launch delivery workflow canvas",
    exact: true,
  });
  await canvas.locator(".react-flow__node").filter({ hasText: "In progress" }).click();
  await page.getByLabel("Status name", { exact: true }).fill("Building");
  await select(page, "Movement", "Restricted");
  await canvas.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(canvas.getByRole("button", { name: "Connect", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const source = canvas.locator(".react-flow__node").filter({ hasText: "Not started" });
  await source.click();
  await canvas.locator(".react-flow__node").filter({ hasText: "Building" }).click();
  await source.click();
  await canvas.locator(".react-flow__node").filter({ hasText: "In review" }).click();
  const bypass = canvas.locator(
    '.react-flow__edge[aria-label="Transition from Not started to In review"]',
  );
  const middle = canvas.locator(".react-flow__node").filter({ hasText: "Building" });
  await expect
    .poll(async () => {
      const bounds = await middle.boundingBox();
      if (!bounds) return false;
      return bypass.locator(".react-flow__edge-path").evaluate((element, box) => {
        if (!(element instanceof SVGPathElement)) return false;
        const transform = element.getScreenCTM();
        if (!transform) return false;
        const length = element.getTotalLength();
        if (length === 0) return false;
        for (let step = 0; step <= 200; step++) {
          const point = element.getPointAtLength((length * step) / 200).matrixTransform(transform);
          const withinX = point.x > box.x && point.x < box.x + box.width;
          const withinY = point.y > box.y && point.y < box.y + box.height;
          if (withinX && withinY) return false;
        }
        return true;
      }, bounds);
    })
    .toBe(true);

  await settingsSection("Task types").click();
  await page.getByRole("button", { name: "New task type", exact: true }).click();
  await page
    .getByRole("region", { name: "New task type settings", exact: true })
    .getByLabel("Type name", { exact: true })
    .fill("Launch");
  await page
    .getByRole("region", { name: "Launch settings", exact: true })
    .getByRole("combobox", { name: "Workflow", exact: true })
    .click();
  await page.getByRole("option", { name: "Launch delivery", exact: true }).click();

  await settingsSection("Custom fields").click();
  await page.getByRole("button", { name: "New field", exact: true }).click();
  await page.getByLabel("Field name", { exact: true }).fill("Internal reference");
  await page.getByRole("button", { name: "New field", exact: true }).click();
  await page.getByLabel("Field name", { exact: true }).fill("Launch notes");
  const fields = page.getByRole("navigation", { name: "Custom fields", exact: true });
  await fields.getByRole("button", { name: /Internal reference/ }).click();
  await expect(page.getByLabel("Field name", { exact: true })).toHaveValue("Internal reference");
  await page.getByRole("searchbox", { name: "Find a field", exact: true }).fill("Launch");
  await expect(fields.getByRole("button", { name: /Internal reference/ })).toHaveCount(0);
  await fields.getByRole("button", { name: /Launch notes/ }).click();
  await page.getByLabel("Field name", { exact: true }).fill("Launch brief");
  await page
    .getByRole("region", { name: "Launch brief settings", exact: true })
    .getByRole("checkbox", { name: "Applies to Launch", exact: true })
    .check();

  await settingsSection("Layouts").click();
  await page.getByRole("button", { name: "New layout", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Task layout editor", exact: true });
  await editor.getByRole("button", { name: "Layout settings", exact: true }).click();
  await page.getByLabel("Layout name", { exact: true }).fill("Launch sheet");
  await page.getByLabel("Layout name", { exact: true }).press("Escape");
  await editor.getByRole("button", { name: "Section", exact: true }).click();
  await editor
    .getByRole("button", { name: "Settings for section New section", exact: true })
    .click();
  await page.getByLabel("Section name", { exact: true }).fill("Launch overview");
  await select(page, "Columns for Launch overview", "Two columns");
  await page.getByLabel("Section name", { exact: true }).press("Escape");
  const statusBlock = editor.getByRole("group", { name: "Arrange status", exact: true });
  await statusBlock.click();
  await editor
    .getByRole("region", { name: "Block settings", exact: true })
    .getByRole("combobox", { name: "Section for Status", exact: true })
    .click();
  await page.getByRole("option", { name: "Launch overview", exact: true }).click();
  await statusBlock.scrollIntoViewIfNeeded();
  const statusBounds = await statusBlock.boundingBox();
  if (!statusBounds) throw new Error("Status block is not visible for dragging.");
  const columnWidth = (statusBounds.width * 2 + 8) / 12;
  const start = { x: statusBounds.x + 20, y: statusBounds.y + 20 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + columnWidth * 1.4, start.y, { steps: 10 });
  await page.mouse.up();
  await expect(statusBlock).toHaveCSS("--task-grid-column", "2 / span 6");
  const resize = statusBlock.getByRole("button", { name: "Resize status", exact: true });
  const resizeBounds = await resize.boundingBox();
  if (!resizeBounds) throw new Error("Status resize handle is not visible.");
  const handle = {
    x: resizeBounds.x + resizeBounds.width / 2,
    y: resizeBounds.y + resizeBounds.height / 2,
  };
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + columnWidth * 2.4, handle.y, { steps: 10 });
  await page.mouse.up();
  await expect(statusBlock).toHaveCSS("--task-grid-column", "2 / span 8");
  const originalGrid = editor.locator("[data-task-layout-section]").filter({
    has: page.getByRole("group", { name: "Arrange status", exact: true }),
  });
  const originalSectionId = await originalGrid.getAttribute("data-task-layout-section");
  const originalHeight = await statusBlock.evaluate((element) =>
    getComputedStyle(element).getPropertyValue("--task-grid-min-height"),
  );
  const otherGrid = editor.locator("[data-task-layout-section]").filter({
    has: page.getByRole("group", { name: "Arrange assignee", exact: true }),
  });
  await statusBlock.dragTo(otherGrid.getByRole("group", { name: "Arrange assignee", exact: true }));
  await expect(otherGrid.getByRole("group", { name: "Arrange status", exact: true })).toHaveCount(
    1,
  );
  await expect(statusBlock).toHaveCSS("--task-grid-column", /\/ span 8$/);
  await expect(statusBlock).toHaveCSS("--task-grid-min-height", originalHeight);
  await editor.getByRole("button", { name: "Undo layout change", exact: true }).click();
  await expect(otherGrid.getByRole("group", { name: "Arrange status", exact: true })).toHaveCount(
    0,
  );
  await expect(originalGrid).toHaveAttribute("data-task-layout-section", originalSectionId!);
  await expect(statusBlock).toHaveCSS("--task-grid-column", "2 / span 8");
  await expect(statusBlock).toHaveCSS("--task-grid-min-height", originalHeight);
  await editor.getByRole("button", { name: "Add block", exact: true }).click();
  await page.getByRole("combobox", { name: "Search blocks", exact: true }).fill("Launch brief");
  await page.getByRole("option", { name: /Launch brief/ }).click();
  await editor.getByRole("button", { name: "Done", exact: true }).click();
  await select(page, "Layout for Launch", "Launch sheet");
  const published = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().includes(`/tasks/projects/${projectId}/task-configuration`),
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await published).ok()).toBe(true);
  await expect(page.getByRole("status").filter({ hasText: /^All changes saved$/ })).toBeVisible();

  await page.getByRole("tab", { name: "Tasks", exact: true }).click();
  await page
    .getByRole("group", { name: "Project actions", exact: true })
    .getByRole("button", { name: "New task", exact: true })
    .click();
  const taskForm = page.getByRole("dialog", { name: "New task", exact: true });
  await select(page, "Type", "Launch");
  await taskForm.getByLabel("Task title", { exact: true }).fill("Ship the launch page");
  await taskForm.getByLabel("Launch brief", { exact: true }).fill("Ready for customer review");
  await taskForm.getByRole("button", { name: "Create task", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Task", exact: true });
  await expect(
    sheet.getByRole("heading", { name: "Ship the launch page", exact: true }),
  ).toBeVisible();
  await select(page, "Status", "Building");
  const taskId = new URL(page.url()).searchParams.get("taskId")!;
  await expect
    .poll(
      async () =>
        (await detail(account, projectId)).tasks.find((task) => task.entityId === taskId)?.status,
    )
    .toBe("in_progress");

  await page.reload();
  await expect(
    sheet.getByRole("heading", { name: "Ship the launch page", exact: true }),
  ).toBeVisible();
  await expect(sheet.getByText("Launch", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("combobox", { name: "Status", exact: true })).toHaveText("Building");
  await expect(
    sheet.locator('div[style*="--task-grid-column:"]').filter({
      has: page.getByRole("combobox", { name: "Status", exact: true }),
    }),
  ).toHaveCSS("--task-grid-column", "2 / span 8");
  await expect(sheet.getByLabel("Launch brief", { exact: true })).toHaveValue(
    "Ready for customer review",
  );
  await expect(sheet.getByRole("heading", { name: "Launch overview", exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Close task", exact: true }).click();
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await settingsSection("Layouts").click();
  await page.getByRole("button", { name: "Edit layout Launch sheet", exact: true }).click();
  await expect(statusBlock).toHaveCSS("--task-grid-column", "2 / span 8");
});
