import { createCrm } from "../../../../server/integration/test-support/crm";
import { createAgent } from "../../test-support/agents/agent-work";
import { post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

for (const kind of ["task", "company"] as const) {
  test(`${kind} discussion adds and removes an owned agent without human membership controls`, async ({
    actors,
    client,
  }) => {
    const owner = actors.sender;
    let entityId: string;
    if (kind === "task") {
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
      entityId = task.id;
    } else {
      entityId = (await createCrm(owner, { action: "createCompany", name: "Northwind" })).entityId;
    }
    const { conversationId } = await post<{ conversationId: string }>(owner, "context/discussion", {
      organizationId: owner.organizationId,
      entityId,
    });
    const agent = await createAgent(owner, "Launch assistant");
    const user = await client(owner);
    await visit(user, conversationId);
    await user.page.getByRole("button", { name: "Add people and agents", exact: true }).click();
    const dialog = user.page.getByRole("dialog");
    const picker = dialog.getByRole("combobox", { name: "People and agents", exact: true });
    await expect(picker).toHaveAttribute("placeholder", "Search your agents");
    await picker.fill(agent.name);
    await expect(dialog.getByRole("option").filter({ hasText: owner.name })).toHaveCount(0);
    await captureScreenshot(user.page, `${kind}-discussion-add-agent`);
    await dialog.getByRole("option").filter({ hasText: agent.name }).click();
    await dialog.getByRole("button", { name: "Add agents", exact: true }).click();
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
