import { conversation, post, test, visit } from "../test-support/fixtures";
import { detail, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

test("removing channel access clears an open Inbox Zero settings draft and the thread preview", async ({
  actors: { sender, member },
  client,
}) => {
  const { organizationId } = member;
  const { id: conversationId } = await conversation(sender, [member.email]);
  const body = "Confirm the private release date";
  await post(sender, "messaging/messages", { conversationId, body });
  const name = "Confidential release discussions";
  const saved = await member.request.put("/api/v1/inbox-zero", {
    data: {
      organizationId,
      revision: 0,
      defaultView: false,
      sources: [{ id: crypto.randomUUID(), kind: "channel", conversationId, enabled: true, name }],
    },
  });
  expect(saved.ok()).toBe(true);
  const user = await client(member);
  const { page } = user;
  await visit(user, undefined, "/notifications", { tab: "zero" });
  await expect(page.getByRole("link", { name: body })).toBeVisible();
  await page.getByRole("button", { name: "Configure Inbox Zero" }).click();
  await expect(page.getByRole("dialog").getByText(name)).toBeVisible();
  const members = await sender.request.get("/api/v1/messaging/conversations/members", {
    params: { organizationId, conversationId },
  });
  const { data } = await members.json();
  const actorId = data.find((actor: { name: string }) => actor.name === member.name).actorId;
  const revoked = await sender.request.post("/api/v1/messaging/members/remove", {
    data: { organizationId, conversationId, actorId },
  });
  expect(revoked.ok()).toBe(true);
  await expect(page.getByText(body)).toHaveCount(0);
  await expect(page.getByText(name)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Inbox Zero 0" })).toBeVisible();
});

test("revoking access clears private Inbox names and links, including expanded history", async ({
  actors,
  client,
}) => {
  const project = await post<{ id: string }>(actors.sender, "tasks/mutations", {
    organizationId: actors.sender.organizationId,
    action: "createProject",
    name: "Confidential launch plan",
  });
  await share(actors.sender, project.id, actors.member.name, "edit");
  const member = await client(actors.member);
  await visit(member, undefined, "/notifications");
  await member.page.getByRole("tab", { name: "Updates", exact: true }).click();
  const list = member.page.getByRole("region", { name: "Notification activity" });
  await expect(
    list.getByRole("link", { name: /shared Confidential launch plan with you/ }),
  ).toBeVisible();
  await share(actors.sender, project.id, actors.member.name, "view");
  await expect(list.getByText("Can view", { exact: true })).toBeVisible();
  const data = await detail(actors.sender, project.id);
  const target = data.actors.find((actor) => actor.name === actors.member.name)!;
  await post(actors.sender, "tasks/mutations", {
    organizationId: actors.sender.organizationId,
    action: "revoke",
    projectEntityId: project.id,
    actorEntityId: target.entityId,
  });
  await expect(
    list.getByRole("button", { name: /removed your access to .*resource/ }),
  ).toBeVisible();
  await expect(list.getByText("Confidential launch plan", { exact: true })).toHaveCount(0);
  await expect(list.getByRole("link")).toHaveCount(0);
  await list.getByRole("button", { name: "Show all 3 updates", exact: true }).click();
  const history = list.getByRole("list", { name: "Group events" });
  await expect(history.getByRole("listitem")).toHaveCount(3);
  await expect(history.getByRole("link")).toHaveCount(0);
  await expect(history.getByText("Confidential launch plan", { exact: true })).toHaveCount(0);
});
