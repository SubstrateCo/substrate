import { createAgent } from "../../test-support/agents/agent-work";
import { test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

test("the owner adds a subscription, raises its level, pauses it and deletes it", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const user = await client(owner);
  const { page } = user;
  await visit(user, undefined, "/agents", { agentId: agent.id, settings: "subscriptions" });
  const settings = page.getByRole("region", { name: "Agent settings", exact: true });

  await settings.getByRole("button", { name: "New subscription", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New subscription", exact: true });
  await editor.getByRole("radio", { name: "Record types", exact: true }).click();
  await editor.getByRole("checkbox", { name: "Tasks", exact: true }).click();
  await editor
    .getByLabel("What should it do?", { exact: true })
    .fill("Tell me when a task is blocked.");
  await editor.getByRole("button", { name: "Create subscription", exact: true }).click();
  await expect(editor).toHaveCount(0);

  const subscriptions = settings.getByRole("list", { name: "Subscriptions", exact: true });
  const active = subscriptions.getByRole("list", { name: "Active", exact: true });
  await expect(active.getByText("All tasks", { exact: true })).toBeVisible();
  await expect(active.getByText("Report", { exact: true })).toBeVisible();
  await expect(active.getByText("Added by you", { exact: true })).toBeVisible();
  await expect(active.getByRole("button", { name: /notes$/i })).toHaveCount(0);

  await active.getByRole("button", { name: "Edit All tasks", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit All tasks", exact: true });
  await edit.getByRole("combobox", { name: "What it may do", exact: true }).click();
  await page.getByRole("option", { name: "Act", exact: true }).click();
  await expect(
    edit.getByText("Can message you and change records on its own", { exact: false }),
  ).toBeVisible();
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(active.getByText("Act", { exact: true })).toBeVisible();

  await active.getByRole("switch", { name: "Listen to All tasks", exact: true }).click();
  const paused = subscriptions.getByRole("list", { name: "Paused", exact: true });
  await expect(paused.getByText("All tasks", { exact: true })).toBeVisible();
  await expect(
    paused.getByRole("switch", { name: "Listen to All tasks", exact: true }),
  ).not.toBeChecked();

  const response = await owner.request.get("/api/v1/agent-work/subscriptions", {
    params: { organizationId: owner.organizationId, userAgentId: agent.id },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { data: stored } = z
    .object({
      data: z.array(z.object({ scope: z.string(), level: z.string(), status: z.string() })),
    })
    .parse(await response.json());
  // The server may also keep the agent's built-in "responsible" subscription.
  expect(stored.filter((item) => item.scope === "type")).toEqual([
    { scope: "type", level: "act", status: "paused" },
  ]);

  await paused.getByRole("button", { name: "Delete All tasks", exact: true }).click();
  const confirm = page.getByRole("dialog", {
    name: "Delete the subscription to All tasks?",
    exact: true,
  });
  await confirm.getByRole("button", { name: "Delete subscription", exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(settings.getByText("All tasks", { exact: true })).toHaveCount(0);
});
