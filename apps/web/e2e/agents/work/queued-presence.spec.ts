import { createAgent } from "../../test-support/agents/agent-work";
import { conversation, post, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";
import { z } from "zod";

test("pausing a watch clears its queued indicator for another member without exposing controls", async ({
  actors,
  client,
}) => {
  const owner = actors.sender;
  const agent = await createAgent(owner);
  const channel = await conversation(owner, [actors.member.email]);
  const saved = await owner.request.post("/api/v1/agent-work/subscriptions", {
    data: {
      organizationId: owner.organizationId,
      userAgentId: agent.id,
      scope: "conversation",
      conversationId: channel.id,
      instructions: "Review actionable bug reports.",
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  const { data: subscription } = z
    .object({ data: z.object({ id: z.string() }) })
    .parse(await saved.json());
  const reader = await client(actors.member);
  await visit(reader, channel.id);
  // Owner messages reach the watch without a colleague-address model decision.
  await post(owner, "messaging/messages", {
    conversationId: channel.id,
    body: "The settings page crashes when I open it.",
  });
  const queued = reader.page.getByRole("button", { name: "1 queued", exact: true });
  await queued.click();
  const activity = reader.page.getByRole("dialog", { name: "Agent activity", exact: true });
  await expect(activity.getByText(agent.name, { exact: true })).toBeVisible();
  // The watch can finish gathering updates before the reader opens the dialog.
  await expect(activity.getByText(/^(Gathering updates|Queued)$/)).toBeVisible();
  await expect(
    activity.getByRole("button", { name: /Stop run|Open transcript|Send now/ }),
  ).toHaveCount(0);
  const paused = await owner.request.patch(`/api/v1/agent-work/subscriptions/${subscription.id}`, {
    data: { organizationId: owner.organizationId, changes: { paused: true } },
  });
  expect(paused.ok(), await paused.text()).toBe(true);
  await expect(queued).toHaveCount(0);
  await expect(activity).toHaveCount(0);
});
