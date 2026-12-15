import { post, test, visit } from "../test-support/fixtures";
import { detail, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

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
  await expect(member.page.getByRole("tab", { name: "Focus", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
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
  await list.getByRole("button", { name: "Mark as read", exact: true }).click();
  await expect(member.page.getByRole("heading", { name: "You’re all caught up" })).toBeVisible();
});
