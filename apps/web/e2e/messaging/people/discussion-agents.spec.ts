import { createContactRecord } from "../../../../server/integration/test-support/contacts";
import { createAgent } from "../../test-support/agents/agent-work";
import { post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("task and company discussions add and remove an owned agent without human membership controls", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const taskEntity = async () => {
    const project = await post<{ id: string }>(owner, "tasks/mutations", {
      organizationId: owner.organizationId,
      action: "createProject",
      name: "Launch readiness",
    });
    const task = await post<{ id: string }>(owner, "tasks/mutations", {
      organizationId: owner.organizationId,
      action: "createTask",
      projectEntityId: project.id,
      title: "Review launch checklist",
    });
    return task.id;
  };
  const companyEntity = async () =>
    (await createContactRecord(owner, { action: "createCompany", name: "Northwind" })).entityId;
  const discussion = async (entityId: string) =>
    (
      await post<{ conversationId: string }>(owner, "context/discussion", {
        organizationId: owner.organizationId,
        entityId,
      })
    ).conversationId;
  const [task, company, agent] = await Promise.all([
    taskEntity().then(discussion),
    companyEntity().then(discussion),
    createAgent(owner, "Launch assistant"),
  ]);
  const user = await client(owner);
  for (const [kind, conversationId] of [
    ["task", task],
    ["company", company],
  ] as const) {
    await test.step(`${kind} discussion`, async () => {
      await visit(user, conversationId);
      await user.page.getByRole("button", { name: "Add people and agents", exact: true }).click();
      const dialog = user.page.getByRole("dialog");
      const picker = dialog.getByRole("combobox", { name: "People and agents", exact: true });
      await expect(picker).toHaveAttribute("placeholder", "Search your agents");
      await picker.fill(agent.name);
      await expect(dialog.getByRole("option").filter({ hasText: owner.name })).toHaveCount(0);
      await captureScreenshot(user.page, `${kind}-discussion-add-agent`);
      await dialog.getByRole("option").filter({ hasText: agent.name }).click();
      await dialog.getByRole("button", { name: "Add 1 agent", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const members = user.page.getByRole("button", { name: "Members, 1 member", exact: true });
      await members.click();
      const row = user.page.getByRole("listitem").filter({ hasText: agent.name });
      await expect(row).toBeVisible();
      await captureScreenshot(user.page, `${kind}-discussion-agent-added`);
      await row.getByRole("button", { name: `Remove ${agent.name}`, exact: true }).click();
      const remove = user.page.getByRole("dialog");
      await remove.getByRole("button", { name: "Remove member", exact: true }).click();
      await expect(remove).toHaveCount(0);
      await expect(members).toHaveCount(0);
      await expect(
        user.page.getByRole("button", { name: "Conversation actions", exact: true }),
      ).toHaveCount(0);
      await user.page.reload();
      await expect(members).toHaveCount(0);
      await expect(
        user.page.getByRole("button", { name: "Add people and agents", exact: true }),
      ).toBeVisible();
    });
  }
});
