import type { RecordSidebar, RecordSidebarAction } from "@substrate/contracts/record-sidebar";

import { rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const write = (actor: Actor, action: RecordSidebarAction, origin = appOrigin) =>
  actor.request.post("/api/v1/record-sidebar", {
    headers: { origin },
    data: { organizationId: actor.organizationId, entityType: "project", ...action },
  });
const read = (actor: Actor) =>
  actor.request.get("/api/v1/record-sidebar", {
    params: { organizationId: actor.organizationId, entityType: "project" },
  });

test("personal sidebar HTTP writes enforce identity, origin, workspace, access and input boundaries", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const entityId = await tasks.create(owner, { action: "createProject", name: "Private launch" });
  const sidebar = await result<RecordSidebar>(
    await write(owner, {
      action: "create",
      name: "Personal",
      entityId,
    }),
  );
  const sectionId = sidebar.sections[0]!.id;
  expect(sidebar.items).toContainEqual({
    id: entityId,
    sectionId,
    sidebarSortKey: expect.any(String),
  });
  expect(await result<RecordSidebar>(await read(member))).toEqual({ sections: [], items: [] });
  await rejected(await write(member, { action: "rename", sectionId, name: "Stolen" }), [
    "Personal",
  ]);
  await rejected(
    await write(member, {
      action: "place",
      entityId,
      sectionId: null,
      afterEntityId: null,
    }),
    ["Private launch"],
  );
  await rejected(
    await outsider.request.get("/api/v1/record-sidebar", {
      params: { organizationId: owner.organizationId, entityType: "project" },
    }),
    ["Personal", "Private launch"],
  );
  expect(
    (
      await write(owner, { action: "create", name: "Denied" }, "https://untrusted.example.test")
    ).status(),
  ).toBe(403);
  expect(
    (
      await anonymous.post("/api/v1/record-sidebar", {
        headers: { origin: appOrigin },
        data: {
          organizationId: owner.organizationId,
          entityType: "project",
          action: "create",
          name: "No session",
        },
      })
    ).status(),
  ).toBe(401);
  expect(
    (
      await owner.request.post("/api/v1/record-sidebar", {
        headers: { origin: appOrigin },
        data: {
          organizationId: owner.organizationId,
          entityType: "task",
          action: "create",
          name: "Wrong type",
        },
      })
    ).status(),
  ).toBe(400);
  expect((await write(owner, { action: "create", name: " " })).status()).toBe(400);
  expect(await result<RecordSidebar>(await read(owner))).toEqual(sidebar);
  const removed = await result<RecordSidebar>(await write(owner, { action: "delete", sectionId }));
  expect(removed.sections).toEqual([]);
  expect(removed.items).toContainEqual({ id: entityId, sectionId: null, sidebarSortKey: null });
});
