import { expectChange, post, send, test, visit } from "../test-support/fixtures";
import { captureScreenshot } from "../test-support/screenshots";
import { detail, project, select, selectProjectView, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("task drafts and the inspector keep unsaved work, explicit close checks edits, and a blocking link marks a task blocked", async ({
  actors,
  client,
}) => {
  await test.step("task drafts ask before navigation and project drafts stay with their project", async () => {
    const first = await project(actors.sender);
    const second = await project(actors.sender);
    const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
      action: "createTask",
      organizationId: actors.sender.organizationId,
      projectEntityId: first.entityId,
      title: "Draft target",
    });
    await post(actors.sender, "tasks/mutations", {
      action: "createTask",
      organizationId: actors.sender.organizationId,
      projectEntityId: first.entityId,
      title: "Other task",
    });
    const sender = await client(actors.sender);
    await visit(sender, undefined, "/tasks", { projectId: first.entityId, taskId: task.id });
    await sender.page.getByRole("button", { name: "Edit task" }).click();
    await sender.page.getByLabel("Task title").fill("Unsaved task title");
    await sender.page
      .getByRole("link", { name: /^Not started: Other task/ })
      .getByText("Other task", { exact: true })
      .click();
    await sender.page.getByRole("button", { name: "Keep editing" }).click();
    await expect(sender.page.getByLabel("Task title")).toHaveValue("Unsaved task title");
    await sender.page.getByRole("button", { name: "Close task" }).click();
    await expect(
      sender.page.getByRole("dialog", { name: "Discard unsaved changes?" }),
    ).toBeVisible();
    await sender.page.getByRole("button", { name: "Keep editing" }).click();
    await expect(sender.page.getByLabel("Task title")).toHaveValue("Unsaved task title");
    await selectProjectView(sender.page, "Settings");
    await sender.page.getByRole("button", { name: "Discard changes" }).click();
    await expect(sender.page.getByRole("dialog", { name: "Task", exact: true })).toHaveCount(0);
    await sender.page.getByLabel("Project name", { exact: true }).fill("Unsaved project name");
    await sender.page.getByRole("link", { name: second.name, exact: true }).click();
    await sender.page.getByRole("button", { name: "Discard changes" }).click();
    await expect(
      sender.page.getByRole("heading", { name: second.name, level: 1, exact: true }),
    ).toBeVisible();
    await selectProjectView(sender.page, "Settings");
    await expect(sender.page.getByLabel("Project name", { exact: true })).toHaveValue(second.name);
  });

  await test.step("outside clicks and background task changes keep the desktop inspector draft", async () => {
    const created = await project(actors.sender);
    const [first] = await Promise.all(
      ["Open task", "Other task"].map((title) =>
        post<{ id: string }>(actors.sender, "tasks/mutations", {
          action: "createTask",
          organizationId: actors.sender.organizationId,
          projectEntityId: created.entityId,
          title,
        }),
      ),
    );
    if (!first) throw new Error("Expected the first task to be created");
    const user = await client(actors.sender);
    await visit(user, undefined, "/tasks", { projectId: created.entityId, taskId: first.id });
    const inspector = user.page.getByRole("dialog", { name: "Task", exact: true });
    const outside = user.page.getByLabel("Search tasks", { exact: true });
    await expect(inspector.getByRole("heading", { name: "Open task", exact: true })).toBeVisible();
    await user.page
      .getByRole("link", { name: /^Not started: Other task/ })
      .getByText("Other task", { exact: true })
      .click();
    await expect(inspector.getByRole("heading", { name: "Other task", exact: true })).toBeVisible();
    await inspector.getByRole("heading", { name: "Other task", exact: true }).click();
    await expect(inspector).toBeVisible();
    await inspector.getByRole("button", { name: "Edit task", exact: true }).click();
    const title = inspector.getByLabel("Task title", { exact: true });
    await title.fill("Unsaved other task");
    await outside.click();
    await expect(title).toHaveValue("Unsaved other task");
    await title.press("Escape");
    await user.page.getByRole("button", { name: "Keep editing" }).click();
    await expect(
      user.page.getByRole("dialog", { name: "Discard unsaved changes?", exact: true }),
    ).toHaveCount(0);
    await expect(title).toHaveValue("Unsaved other task");
    await expect(title).toBeFocused();
    await title.fill("Other task");
    await outside.click();
    await expect(inspector).toBeVisible();
    await inspector.getByRole("button", { name: "Close task" }).click();
    await expect(inspector).toHaveCount(0);
    await expect.poll(() => new URL(user.page.url()).searchParams.has("taskId")).toBe(false);

    await user.page
      .getByRole("link", { name: /^Not started: Open task/ })
      .getByText("Open task", { exact: true })
      .click();
    await inspector.getByRole("button", { name: "Edit task", exact: true }).click();
    const editor = user.page.getByRole("textbox", { name: "Task title", exact: true });
    const draft = "Unsaved task draft";
    await editor.fill(draft);
    const since = user.events.length;
    await post(actors.sender, "tasks/mutations", {
      action: "createTask",
      organizationId: actors.sender.organizationId,
      projectEntityId: created.entityId,
      title: "Background task",
    });
    await expectChange(user, since, "tasks");
    await expect(
      user.page.getByRole("link", { name: /^Not started: Background task/ }),
    ).toBeVisible();
    await expect(editor).toHaveValue(draft);
  });

  await test.step("a blocking link marks a task blocked", async () => {
    const created = await project(actors.sender);
    const task = (title: string) =>
      post<{ id: string }>(actors.sender, "tasks/mutations", {
        action: "createTask",
        organizationId: actors.sender.organizationId,
        projectEntityId: created.entityId,
        title,
      });
    const waiting = `Waiting ${created.entityId}`;
    const blocker = `Blocker ${created.entityId}`;
    const [first] = await Promise.all([task(waiting), task(blocker)]);
    const sender = await client(actors.sender);
    await visit(sender, undefined, "/tasks", { projectId: created.entityId, taskId: first.id });
    const links = sender.page.getByRole("region", { name: "Linked tasks", exact: true });
    await sender.page.getByRole("button", { name: "Add to task", exact: true }).click();
    await sender.page.getByRole("button", { name: "Link a task", exact: true }).click();
    const picker = sender.page.getByRole("dialog", { name: "Link a task", exact: true });
    await picker.getByRole("combobox", { name: "Task", exact: true }).click();
    await picker.getByPlaceholder("Search tasks", { exact: true }).fill(blocker);
    await sender.page.getByRole("option", { name: new RegExp(blocker) }).click();
    await picker.getByRole("button", { name: "Link task", exact: true }).click();
    await expect(
      links
        .getByRole("group", { name: "Is blocked by", exact: true })
        .getByRole("link", { name: blocker, exact: true }),
    ).toBeVisible();
    await sender.page.getByRole("button", { name: "Filter", exact: true }).click();
    await sender.page.getByRole("option", { name: "Scope", exact: true }).click();
    await sender.page.getByRole("option", { name: "Blocked", exact: true }).click();
    await expect(
      sender.page.getByRole("group", { name: "Scope: Blocked", exact: true }),
    ).toBeVisible();
    await expect(
      sender.page.getByRole("link", { name: new RegExp(`^Not started: ${waiting}.*Blocked`) }),
    ).toBeVisible();
    await expect(
      sender.page.getByRole("link", { name: new RegExp(`^Not started: ${blocker}`) }),
    ).toHaveCount(0);
  });
});

test("assignment notifies a project member, whose discussion message reaches the owner live", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  await share(actors.sender, created.entityId, actors.member.name, "edit");
  const [sender, member] = await Promise.all([client(actors.sender), client(actors.member)]);
  await Promise.all([
    visit(sender, undefined, "/tasks", { projectId: created.entityId }),
    visit(member, undefined, "/notifications"),
  ]);
  await member.page.getByRole("tab", { name: "Updates", exact: true }).click();
  const since = member.events.length;
  await sender.page
    .getByRole("group", { name: "Project actions", exact: true })
    .getByRole("button", { name: "New task", exact: true })
    .click();
  const title = `Assigned ${created.entityId}`;
  await sender.page.getByLabel("Task title", { exact: true }).fill(title);
  await select(sender.page, "Assignee", actors.member.name);
  await sender.page.getByRole("button", { name: "Create task", exact: true }).click();
  const notice = member.page.getByRole("listitem").filter({ hasText: title });
  await expect(notice.getByRole("link")).toHaveAccessibleName(
    `${actors.sender.name} assigned you ${title}, unread`,
  );
  await expectChange(member, since, "notifications");
  await notice.getByRole("link").click();
  await expect(
    member.page
      .getByRole("region", { name: "Task details", exact: true })
      .getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await member.page.getByRole("button", { name: "Add to task", exact: true }).click();
  await member.page.getByRole("link", { name: "Start discussion", exact: true }).click();
  await sender.page.getByRole("button", { name: "Add to task", exact: true }).click();
  await sender.page.getByRole("link", { name: "Start discussion", exact: true }).click();
  await expect(member.page.getByRole("textbox", { name: /^Message / })).toBeVisible();
  await expect(sender.page.getByRole("textbox", { name: /^Message / })).toBeVisible();
  const conversationId = new URL(member.page.url()).searchParams.get("conversationId")!;
  const ownerSince = sender.events.length;
  const message = `Ready for review ${created.entityId}`;
  await send(member.page, message);
  await expect(sender.page.getByText(message, { exact: true })).toBeVisible();
  await expectChange(sender, ownerSince, "messaging", conversationId);
});

test("canceling removal keeps assignments until the owner confirms both changes", async ({
  actors,
  client,
}) => {
  const { entityId: projectEntityId } = await project(actors.sender);
  await share(actors.sender, projectEntityId, actors.member.name, "view");
  const read = () => detail(actors.sender, projectEntityId);
  const assigneeActorEntityId = (await read()).actors.find(
    (actor) => actor.name === actors.member.name,
  )!.entityId;
  await post(actors.sender, "tasks/mutations", {
    organizationId: actors.sender.organizationId,
    action: "createTask",
    projectEntityId,
    title: "Assigned work",
    assigneeActorEntityId,
  });
  const sender = await client(actors.sender);
  await visit(sender, undefined, "/tasks", { projectId: projectEntityId });
  await selectProjectView(sender.page, "Settings");
  await sender.page.getByRole("button", { name: "Share", exact: true }).click();
  const remove = sender.page.getByRole("button", { name: `Remove ${actors.member.name}’s access` });
  await remove.click();
  const dialog = sender.page.getByRole("dialog", { name: "Remove direct access?" });
  await expect(dialog).toContainText("unassign 1 task");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect((await read()).tasks[0]?.assigneeActorEntityId).toBe(assigneeActorEntityId);
  await remove.click();
  await dialog.getByRole("button", { name: "Remove access and unassign tasks" }).click();
  await expect(remove).toHaveCount(0);
  const after = await read();
  expect(after.tasks[0]?.assigneeActorEntityId).toBeNull();
  expect(after.members.map((member) => member.actorEntityId)).not.toContain(assigneeActorEntityId);
});

test("project sharing needs confirmation and revocation removes cached private content live", async ({
  actors,
  client,
}) => {
  const created = await project(actors.sender);
  const title = `Private task ${created.entityId}`;
  const task = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    title,
  });
  const [sender, member] = await Promise.all([client(actors.sender), client(actors.member)]);
  await Promise.all([
    visit(sender, undefined, "/tasks", { projectId: created.entityId }),
    visit(member, undefined, "/tasks"),
  ]);
  await expect(member.page.getByRole("link", { name: created.name, exact: true })).toHaveCount(0);
  await selectProjectView(sender.page, "Settings");
  await sender.page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(
    sender.page.getByRole("dialog", { name: `Share ${created.name}`, exact: true }),
  ).toBeVisible();
  await sender.page
    .getByRole("combobox", { name: "Add people", exact: true })
    .fill(actors.member.name);
  await sender.page.getByRole("option").filter({ hasText: actors.member.name }).click();
  await select(sender.page, "Access", "Can view");
  await captureScreenshot(sender.page, "sharing-project-selected");
  expect(
    (await detail(actors.sender, created.entityId)).members.map((item) => item.name),
  ).not.toContain(actors.member.name);
  await sender.page.getByRole("button", { name: "Review access", exact: true }).click();
  await sender.page
    .getByRole("dialog", { name: "Change access?", exact: true })
    .getByRole("button", { name: "Share", exact: true })
    .click();
  await expect(
    sender.page.getByRole("list", { name: "People with access", exact: true }),
  ).toContainText(actors.member.name);
  await captureScreenshot(sender.page, "sharing-project-access");
  await sender.page.getByRole("button", { name: "Close", exact: true }).click();
  await member.page.getByRole("link", { name: created.name, exact: true }).click();
  await member.page.getByRole("link", { name: new RegExp(`^Not started: ${title}`) }).click();
  await expect.poll(() => new URL(member.page.url()).searchParams.get("taskId")).toBe(task.id);
  await expect(
    member.page
      .getByRole("region", { name: "Task details", exact: true })
      .getByRole("heading", { name: title, exact: true }),
  ).toBeVisible();
  await expect(member.page.getByRole("button", { name: "Edit task", exact: true })).toHaveCount(0);
  await member.page.getByRole("button", { name: "Close task", exact: true }).click();
  await member.page.getByRole("radio", { name: "Board", exact: true }).click();
  const board = member.page.getByRole("region", { name: "Task board", exact: true });
  await expect(board.getByRole("button", { name: /^Change status/ })).toHaveCount(0);
  await expect(board.getByRole("button", { name: /^Add task/ })).toHaveCount(0);
  await board.getByRole("link", { name: `Open ${title}`, exact: true }).click();
  await expect(member.page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  const since = member.events.length;
  await sender.page.getByRole("button", { name: "Share", exact: true }).click();
  await sender.page
    .getByRole("button", { name: `Remove ${actors.member.name}’s access`, exact: true })
    .click();
  await sender.page.getByRole("button", { name: "Remove access", exact: true }).click();
  await expectChange(member, since, "access");
  await expect(
    member.page.getByRole("heading", { name: "Project unavailable", exact: true }),
  ).toBeVisible();
  await expect(member.page.getByText(title, { exact: true })).toHaveCount(0);
  await expect(member.page.getByRole("link", { name: created.name, exact: true })).toHaveCount(0);
  await member.page.getByRole("button", { name: "Search", exact: true }).click();
  await member.page.getByRole("combobox", { name: "Search workspace", exact: true }).fill(title);
  await expect(member.page.getByText(`No results for “${title}”`, { exact: true })).toBeVisible();
  await expect(member.page.getByRole("link", { name: `Task: ${title}`, exact: true })).toHaveCount(
    0,
  );
});
