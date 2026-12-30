import type { LabelMutation } from "@substrate/contracts/labels";

import { rejected, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { sharedTasks } from "../test-support/tasks";
import { expect } from "@playwright/test";

const write = (actor: Actor, change: LabelMutation) =>
  actor.request.post("/api/v1/labels", {
    headers: { origin: appOrigin },
    data: { ...change, organizationId: actor.organizationId },
  });

test("workspace labels include archived entries but grant no task access", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const { visible, secret } = await sharedTasks(owner, member, "view");
  const name = "Release review";
  const color = "#ef4444";
  const { id } = await result<{ id: string }>(
    await write(owner, { action: "create", name, color }),
  );
  const assign = (actor: Actor, recordId: string) =>
    write(actor, { action: "assign", recordId, add: [id] });
  await result(await assign(owner, visible));
  await rejected(await assign(member, visible));
  await rejected(await assign(member, secret), ["Undisclosed acquisition"]);
  await rejected(await write(outsider, { action: "delete", id }), [name]);
  await result(await write(owner, { action: "update", id, archived: true }));
  const catalog = await member.request.get("/api/v1/labels", {
    params: { organizationId: member.organizationId },
  });
  expect(await result(catalog)).toContainEqual({ id, name, color, archived: true });
});
