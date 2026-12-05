import { post, test, visit } from "../test-support/fixtures";
import { captureScreenshot, capturingScreenshots } from "../test-support/screenshots";
import { detail, project } from "../test-support/tasks";
import { expect, type Locator, type Page } from "@playwright/test";

// The target is found after the drag starts, because the list folds empty statuses open only
// then. Each status the pointer crosses also folds open a slot, which moves the statuses below.
// So the pointer follows the target, as a person would, until the target stops moving with the
// pointer on it.
async function drag(page: Page, from: Locator, to: () => Locator, cancel = false) {
  const source = await from.boundingBox();
  if (!source) throw new Error("Drag source is not visible.");
  await from.hover();
  await page.mouse.down();
  await page.mouse.move(source.x + source.width / 2 + 10, source.y + source.height / 2);
  let pointer: { x: number; y: number } | undefined;
  let previous = "";
  await expect
    .poll(
      async () => {
        const target = await to().boundingBox();
        if (!target) return false;
        const box = JSON.stringify(target);
        const still = box === previous;
        previous = box;
        const inside = (axis: "x" | "y", size: "width" | "height") =>
          pointer![axis] > target[axis] + 2 && pointer![axis] < target[axis] + target[size] - 2;
        if (pointer && inside("x", "width") && inside("y", "height")) return still;
        pointer = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
        await page.mouse.move(pointer.x, pointer.y, { steps: 20 });
        return false;
      },
      {
        message: "The drag pointer rests on its target once the list stops moving",
        intervals: [100],
      },
    )
    .toBe(true);
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}

async function dragCard(page: Page, title: string, status: string, cancel = false) {
  const board = page.getByRole("region", { name: "Task board", exact: true });
  await drag(
    page,
    board.getByRole("button", { name: `Open ${title}`, exact: true }),
    () => board.getByRole("region", { name: status, exact: true }),
    cancel,
  );
}

test("board fills wide windows with compact long-title cards, and empty columns create tasks in their status", async ({
  actors,
  client,
}) => {
  await test.step("board fills wide windows and keeps long-title cards compact when columns need scrolling", async () => {
    const created = await project(actors.sender);
    const title =
      "Review the complete workspace onboarding and release readiness checklist before the next product launch";
    await post(actors.sender, "tasks/mutations", {
      action: "createTask",
      organizationId: actors.sender.organizationId,
      projectEntityId: created.entityId,
      title,
    });
    await Promise.all(
      (
        [
          ["Connect workspace data", "in_progress"],
          ["Review launch checklist", "in_review"],
          ["Set up the project", "completed"],
        ] as const
      ).map(([taskTitle, status]) =>
        post(actors.sender, "tasks/mutations", {
          action: "createTask",
          organizationId: actors.sender.organizationId,
          projectEntityId: created.entityId,
          title: taskTitle,
          status,
        }),
      ),
    );
    const user = await client(actors.sender);
    const { page } = user;
    await page.setViewportSize({ width: 2560, height: 1000 });
    await visit(user, undefined, "/tasks", { projectId: created.entityId });
    await page.getByRole("radio", { name: "Board", exact: true }).click();
    const board = page.getByRole("region", { name: "Task board", exact: true });
    const columns = board.getByRole("region");
    await expect(columns.last()).toBeVisible();
    expect(
      await board.evaluate((element) => {
        const last = element.lastElementChild!;
        const padding = parseFloat(getComputedStyle(element).paddingRight);
        return Math.abs(
          element.getBoundingClientRect().right - last.getBoundingClientRect().right - padding,
        );
      }),
    ).toBeLessThanOrEqual(2);
    expect(await board.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );

    if (capturingScreenshots) {
      await page.setViewportSize({ width: 1920, height: 1000 });
      await captureScreenshot(page, "task-board-desktop");
    }
    await page.setViewportSize({ width: 1000, height: 800 });
    for (const column of await columns.all()) {
      expect((await column.boundingBox())!.width).toBeGreaterThanOrEqual(256);
    }
    expect(await board.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const open = board.getByRole("button", { name: `Open ${title}`, exact: true });
    await expect(open).toBeVisible();
    expect(
      await open.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          truncated: element.scrollWidth > element.clientWidth,
          ellipsis: style.textOverflow,
          lines: style.whiteSpace,
        };
      }),
    ).toEqual({ truncated: true, ellipsis: "ellipsis", lines: "nowrap" });
    expect((await open.locator("xpath=ancestor::li").boundingBox())!.height).toBeLessThanOrEqual(
      100,
    );
    await open.focus();
    await expect(page.getByRole("tooltip", { name: title, exact: true })).toBeVisible();
    await open.press("Enter");
    await expect(
      page
        .getByRole("region", { name: "Task details", exact: true })
        .getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
  });

  await test.step("empty columns create tasks in their status, retain subtask context, and scroll within a narrow window", async () => {
    const created = await project(actors.sender);
    const user = await client(actors.sender);
    await visit(user, undefined, "/tasks", { projectId: created.entityId });
    await user.page.getByRole("radio", { name: "Board", exact: true }).click();
    const board = user.page.getByRole("region", { name: "Task board", exact: true });
    await board.getByRole("button", { name: "Add task to In review", exact: true }).click();
    await user.page.getByLabel("Task title", { exact: true }).fill("Review the release");
    await user.page.getByRole("button", { name: "Create task", exact: true }).click();
    const inspector = user.page.getByRole("region", { name: "Task details", exact: true });
    await expect(
      inspector.getByRole("heading", { name: "Review the release", exact: true }),
    ).toBeVisible();
    expect((await detail(actors.sender, created.entityId)).tasks[0]?.status).toBe("in_review");
    await inspector.getByRole("button", { name: "Add subtask", exact: true }).click();
    await user.page.getByLabel("Task title", { exact: true }).fill("Check the links");
    await user.page.getByRole("button", { name: "Create subtask", exact: true }).click();
    await expect(
      inspector.getByRole("heading", { name: "Check the links", exact: true }),
    ).toBeVisible();
    await user.page.getByRole("button", { name: "Close task", exact: true }).click();
    const tasks = (await detail(actors.sender, created.entityId)).tasks;
    const parent = tasks.find((task) => task.title === "Review the release");
    expect(parent).toBeDefined();
    expect(tasks.find((task) => task.title === "Check the links")).toMatchObject({
      parentTaskEntityId: parent!.entityId,
    });
    await user.page.getByRole("searchbox", { name: "Search tasks" }).fill("no matching title");
    await expect(
      user.page.getByRole("heading", { name: "No matching tasks", exact: true }),
    ).toBeVisible();
    await user.page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(
      board.getByRole("button", { name: "Open Check the links", exact: true }),
    ).toBeVisible();
    await user.page.setViewportSize({ width: 1000, height: 800 });
    expect(await board.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    expect(
      await user.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await board
      .getByRole("button", { name: "Add task to Canceled", exact: true })
      .scrollIntoViewIfNeeded();
    await expect(
      board.getByRole("button", { name: "Add task to Canceled", exact: true }),
    ).toBeInViewport();
  });
});

test("board moves persist, filters survive view switches, and failed and canceled drags keep the saved status", async ({
  actors,
  client,
}) => {
  await test.step("board moves persist, filters survive view switches, and cards open the task inspector", async () => {
    const created = await project(actors.sender);
    await post(actors.sender, "tasks/mutations", {
      action: "updateProject",
      organizationId: actors.sender.organizationId,
      projectEntityId: created.entityId,
      name: "Product launch",
      description: "One backlog, two ways to plan the work.",
    });
    await Promise.all(
      (
        [
          ["Design the onboarding flow", "not_started", "high"],
          ["Connect workspace data", "in_progress", "medium"],
          ["Review launch checklist", "in_review", "urgent"],
          ["Set up the project", "completed", "low"],
        ] as const
      ).map(([title, status, priority]) =>
        post(actors.sender, "tasks/mutations", {
          action: "createTask",
          organizationId: actors.sender.organizationId,
          projectEntityId: created.entityId,
          title,
          status,
          priority,
        }),
      ),
    );
    const user = await client(actors.sender);
    const { page } = user;
    await page.setViewportSize({ width: 1600, height: 1000 });
    await visit(user, undefined, "/tasks", { projectId: created.entityId });
    await page.getByRole("radio", { name: "Board", exact: true }).click();
    const board = page.getByRole("region", { name: "Task board", exact: true });
    const progress = board.getByRole("region", { name: "In progress", exact: true });
    await dragCard(page, "Design the onboarding flow", "In progress");
    await expect(
      progress.getByRole("button", { name: "Open Design the onboarding flow", exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          (await detail(actors.sender, created.entityId)).tasks.find(
            (task) => task.title === "Design the onboarding flow",
          )?.status,
      )
      .toBe("in_progress");
    await page.getByRole("searchbox", { name: "Search tasks" }).fill("onboarding");
    await page.getByRole("radio", { name: "List", exact: true }).click();
    await expect(
      page.getByRole("button", { name: /^In progress: Design the onboarding flow/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /In progress: Connect workspace data/ }),
    ).toHaveCount(0);
    await page.getByRole("radio", { name: "Board", exact: true }).click();
    await expect(page.getByRole("searchbox", { name: "Search tasks" })).toHaveValue("onboarding");
    await page.getByRole("searchbox", { name: "Search tasks" }).fill("");
    await board
      .getByRole("button", { name: "Open Design the onboarding flow", exact: true })
      .click();
    await expect(
      page
        .getByRole("region", { name: "Task details", exact: true })
        .getByRole("heading", { name: "Design the onboarding flow", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close task", exact: true }).click();
    const statusMenu = board.getByRole("button", {
      name: "Change status of Design the onboarding flow: In progress",
      exact: true,
    });
    await statusMenu.focus();
    await statusMenu.press("Enter");
    await page.getByRole("menuitemradio", { name: "In review", exact: true }).press("Enter");
    await expect(
      board
        .getByRole("region", { name: "In review", exact: true })
        .getByRole("button", { name: "Open Design the onboarding flow", exact: true }),
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          (await detail(actors.sender, created.entityId)).tasks.find(
            (task) => task.title === "Design the onboarding flow",
          )?.status,
      )
      .toBe("in_review");
    await page.reload();
    await page.getByRole("radio", { name: "Board", exact: true }).click();
    await expect(
      board
        .getByRole("region", { name: "In review", exact: true })
        .getByRole("button", { name: "Open Design the onboarding flow", exact: true }),
    ).toBeVisible();
    await page.getByRole("tab", { name: "Discussions", exact: true }).click();
    await expect(page.getByRole("radio", { name: "Board", exact: true })).toHaveCount(0);
    await page.getByRole("tab", { name: "Tasks", exact: true }).click();
    await expect(page.getByRole("radio", { name: "Board", exact: true })).toBeChecked();
  });

  await test.step("failed and canceled drags keep the saved status, and pending moves cannot overlap", async () => {
    const created = await project(actors.sender);
    await post(actors.sender, "tasks/mutations", {
      action: "createTask",
      organizationId: actors.sender.organizationId,
      projectEntityId: created.entityId,
      title: "Move safely",
    });
    const user = await client(actors.sender);
    await user.page.setViewportSize({ width: 1920, height: 900 });
    await visit(user, undefined, "/tasks", { projectId: created.entityId });
    await user.page.getByRole("radio", { name: "Board", exact: true }).click();
    const board = user.page.getByRole("region", { name: "Task board", exact: true });
    const original = board.getByRole("region", { name: "Not started", exact: true });
    expect(await board.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await dragCard(user.page, "Move safely", "In progress", true);
    await expect(
      original.getByRole("button", { name: "Open Move safely", exact: true }),
    ).toBeVisible();
    expect((await detail(actors.sender, created.entityId)).tasks[0]?.status).toBe("not_started");
    const release = Promise.withResolvers<void>();
    await user.page.route("**/api/v1/tasks/mutations", async (route) => {
      await release.promise;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          success: false,
          error: { code: "INTERNAL_ERROR", message: "Unavailable" },
        }),
      });
    });
    try {
      await dragCard(user.page, "Move safely", "In progress");
      await expect(
        board
          .getByRole("region", { name: "In progress", exact: true })
          .getByRole("button", { name: "Open Move safely", exact: true }),
      ).toBeVisible();
      await dragCard(user.page, "Move safely", "In review");
      await expect(
        board
          .getByRole("region", { name: "In progress", exact: true })
          .getByRole("button", { name: "Open Move safely", exact: true }),
      ).toBeVisible();
      release.resolve();
      await expect(
        original.getByRole("button", { name: "Open Move safely", exact: true }),
      ).toBeVisible();
      await expect(
        user.page.getByText("Couldn't change the status. It was set back.", { exact: true }),
      ).toBeVisible();
      expect((await detail(actors.sender, created.entityId)).tasks[0]?.status).toBe("not_started");
    } finally {
      release.resolve();
      await user.page.unroute("**/api/v1/tasks/mutations");
    }
  });
});

test("list rows drag into another status, including one with no tasks yet", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  await Promise.all(
    (
      [
        ["Design the onboarding flow", "not_started"],
        ["Connect workspace data", "in_progress"],
      ] as const
    ).map(([title, status]) =>
      post(actors.sender, "tasks/mutations", {
        action: "createTask",
        organizationId: actors.sender.organizationId,
        projectEntityId: created.entityId,
        title,
        status,
      }),
    ),
  );
  const user = await client(actors.sender);
  const { page } = user;
  // Empty groups fold open as the drag starts, so drops must still land once the fold ends.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await visit(user, undefined, "/tasks", { projectId: created.entityId });
  const tasks = page.getByRole("region", { name: "Project tasks", exact: true });
  const group = (status: string) => tasks.getByRole("group", { name: status, exact: true });
  const row = (title: string) => page.getByRole("button", { name: new RegExp(`: ${title}`) });
  await expect(group("Completed")).toHaveCount(0);
  await drag(page, row("Design the onboarding flow"), () => group("Completed"));
  await expect(
    group("Completed").getByRole("button", { name: /^Completed: Design the onboarding flow/ }),
  ).toBeVisible();
  await expect(group("Not started")).toHaveCount(0);
  const statuses = async () =>
    (await detail(actors.sender, created.entityId)).tasks.map((task) => task.status).sort();
  await expect.poll(statuses).toEqual(["completed", "in_progress"]);
  await expect(
    page.getByRole("button", { name: /^Change status of Connect workspace data/ }),
  ).toBeEnabled();
  await drag(page, row("Connect workspace data"), () => group("Completed"));
  await expect(group("Completed").getByRole("listitem")).toHaveCount(2);
  await captureScreenshot(page, "task-list-after-drag");
  await expect.poll(statuses).toEqual(["completed", "completed"]);
});
