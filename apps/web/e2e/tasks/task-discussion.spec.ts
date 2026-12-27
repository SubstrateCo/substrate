import { expectChange, post, send, test, visit } from "../test-support/fixtures";
import { project, selectProjectView, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("revoking project access clears an open task discussion live", async ({ actors, client }) => {
  const created = await project(actors.sender);
  await share(actors.sender, created.entityId, actors.member.name, "view");
  const title = `Private discussion ${created.entityId}`;
  const target = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    action: "createTask",
    organizationId: actors.sender.organizationId,
    projectEntityId: created.entityId,
    title,
  });
  const [sender, member] = await Promise.all([client(actors.sender), client(actors.member)]);
  await visit(sender, undefined, "/tasks", { projectId: created.entityId, taskId: target.id });
  await sender.page.getByRole("button", { name: "Add to task", exact: true }).click();
  await sender.page.getByRole("link", { name: "Start discussion", exact: true }).click();
  const body = `Private release notes ${target.id}`;
  await send(sender.page, body);
  await expect(sender.page.getByText(body, { exact: true })).toBeVisible();
  await visit(member, undefined, "/tasks", { projectId: created.entityId, taskId: target.id });
  await member.page.getByRole("link", { name: "View full conversation", exact: true }).click();
  await expect(member.page.getByRole("article").getByText(body, { exact: true })).toBeVisible();

  await visit(sender, undefined, "/tasks", { projectId: created.entityId });
  await selectProjectView(sender.page, "Settings");
  const since = member.events.length;
  await sender.page.getByRole("button", { name: "Share", exact: true }).click();
  await sender.page
    .getByRole("button", { name: `Remove ${actors.member.name}’s access`, exact: true })
    .click();
  await sender.page.getByRole("button", { name: "Remove access", exact: true }).click();
  await expectChange(member, since, "access");
  await expect(
    member.page.getByRole("heading", { name: "Conversation unavailable", exact: true, level: 2 }),
  ).toBeVisible();
  await expect(member.page.getByText(body, { exact: true })).toHaveCount(0);
  await expect(member.page.getByRole("link", { name: title, exact: true })).toHaveCount(0);
  await expect(member.page.getByRole("textbox", { name: /^Message / })).toHaveCount(0);
});
