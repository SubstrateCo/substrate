import { createAgent } from "../../test-support/agents/agent-work";
import { conversation, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("a partial add keeps only the failed agent selected and reports the saved person", async ({
  actors,
  client,
}) => {
  const [agent, channel] = await Promise.all([
    createAgent(actors.sender),
    conversation(actors.sender),
  ]);
  const user = await client(actors.sender);
  await visit(user, channel.id);
  await user.page.getByRole("button", { name: /^Members, / }).click();
  await user.page.getByRole("button", { name: "Invite people and agents", exact: true }).click();
  const dialog = user.page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: "People and agents", exact: true });
  await picker.fill(actors.member.name);
  await dialog.getByRole("option").filter({ hasText: actors.member.email }).click();
  await picker.fill(agent.name);
  await dialog.getByRole("option").filter({ hasText: agent.name }).click();
  const deleted = await actors.sender.request.post("/api/v1/agents/actors/delete", {
    data: { id: agent.id },
  });
  expect(deleted.ok()).toBe(true);
  await dialog.getByRole("button", { name: "Add 1 person and 1 agent", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("1 added.");
  await expect(
    dialog.getByRole("button", { name: `Remove ${actors.member.name}`, exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: `Remove ${agent.name}`, exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await user.page.getByRole("button", { name: "Members, 2 members", exact: true }).click();
  await expect(
    user.page.getByRole("listitem").filter({ hasText: actors.member.name }),
  ).toBeVisible();
  await expect(user.page.getByRole("listitem").filter({ hasText: agent.name })).toHaveCount(0);
});
