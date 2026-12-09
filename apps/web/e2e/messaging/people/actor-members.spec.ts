import { createAgent } from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { captureScreenshot } from "../../test-support/screenshots";
import { expect } from "@playwright/test";

test("channels and groups add a person and owned agent together through Add people", async ({
  actors,
  client,
}) => {
  // Each step adds its own agent, which no conversation holds yet.
  const [channelAgent, groupAgent, otherAgent, channel, group] = await Promise.all([
    createAgent(actors.sender, `Release assistant ${crypto.randomUUID()}`),
    createAgent(actors.sender, `Release assistant ${crypto.randomUUID()}`),
    createAgent(actors.member),
    conversation(actors.sender),
    Promise.all([createAgent(actors.sender), createAgent(actors.sender)]).then((agents) =>
      post<{ id: string }>(actors.sender, "messaging/conversations", {
        kind: "group",
        private: true,
        name: `Launch group ${crypto.randomUUID()}`,
        agentIds: agents.map(({ id }) => id),
      }),
    ),
  ]);
  const user = await client(actors.sender);
  for (const [kind, target, count, agent] of [
    ["channel", channel, 3, channelAgent],
    ["group", group, 5, groupAgent],
  ] as const) {
    await test.step(`${kind} adds a person and owned agent together through Add people`, async () => {
      await visit(user, target.id);
      await user.page.getByRole("button", { name: /^Members, / }).click();
      await user.page
        .getByRole("button", { name: "Invite people and agents", exact: true })
        .click();
      const dialog = user.page.getByRole("dialog");
      const picker = dialog.getByRole("combobox", { name: "People and agents", exact: true });
      await picker.press("ArrowDown");
      await expect(
        dialog.getByRole("option").filter({ hasText: actors.member.name }),
      ).toBeVisible();
      await expect(dialog.getByRole("option").filter({ hasText: agent.name })).toBeVisible();
      await expect(dialog.getByRole("option").filter({ hasText: otherAgent.name })).toHaveCount(0);
      await captureScreenshot(user.page, `unified-${kind}-people-picker`);
      await picker.fill(actors.member.name);
      await dialog.getByRole("option").filter({ hasText: actors.member.email }).click();
      await picker.fill(agent.name);
      const agentOption = dialog.getByRole("option").filter({ hasText: agent.name });
      await expect(agentOption).toHaveAccessibleName(`${agent.name}, Agent`);
      await agentOption.click();
      await dialog.getByRole("button", { name: "Add 1 person and 1 agent", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await user.page
        .getByRole("button", { name: `Members, ${count} members`, exact: true })
        .click();
      await expect(
        user.page.getByRole("listitem").filter({ hasText: actors.member.name }),
      ).toBeVisible();
      const row = user.page
        .getByRole("list", { name: `Agents of ${actors.sender.name}`, exact: true })
        .getByRole("listitem")
        .filter({ hasText: agent.name });
      await expect(row.getByText(agent.name, { exact: true })).toBeVisible();
      await user.page.keyboard.press("Escape");
      await user.page.getByRole("button", { name: /^Members, / }).click();
      await user.page
        .getByRole("button", { name: "Invite people and agents", exact: true })
        .click();
      await picker.fill(agent.name);
      await expect(dialog.getByRole("option").filter({ hasText: agent.name })).toHaveCount(0);
      await picker.fill(actors.member.email);
      await expect(dialog.getByRole("option").filter({ hasText: actors.member.name })).toHaveCount(
        0,
      );
    });
  }
});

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
