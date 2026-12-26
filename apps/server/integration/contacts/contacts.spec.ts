import { concurrently, rejected, result, tasks } from "../test-support/api";
import {
  createContactRecord,
  readContactRecord,
  writeContactRecord,
} from "../test-support/contacts";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a company follow-up is visible only to readers of its project", async ({
  actors: { owner: sharedOwner, member: sharedMember },
  workspace,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const { entityId } = await createContactRecord(owner, {
    action: "createCompany",
    name: "Client",
  });
  const projectEntityId = await tasks.create(owner, { action: "createProject", name: "Private" });
  const task = await createContactRecord(owner, {
    action: "createFollowUp",
    entityId,
    projectEntityId,
    title: "Call back",
    dueDate: "2026-11-14",
    requestId: crypto.randomUUID(),
    consentToTaskAudience: true,
  });
  expect(await result(await readContactRecord(owner, "follow-ups", { entityId }))).toMatchObject({
    tasks: [{ entityId: task.entityId, title: "Call back" }],
    nextAction: { entityId: task.entityId },
  });
  expect(await result(await readContactRecord(member, "follow-ups", { entityId }))).toMatchObject({
    tasks: [],
    nextAction: null,
  });
});

test("Contacts profiles are shared with members and isolated from other organizations", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const contact = await createContactRecord(owner, {
    action: "createContact",
    displayName: "Private contact",
  });
  await concurrently(
    async () =>
      expect(
        await result(await readContactRecord(owner, "contact", { entityId: contact.entityId })),
      ).toMatchObject({ profile: { entityId: contact.entityId, displayName: "Private contact" } }),
    async () =>
      expect(
        await result(await readContactRecord(member, "contact", { entityId: contact.entityId })),
      ).toMatchObject({ profile: { displayName: "Private contact" }, level: "edit" }),
  );
  await result(
    await writeContactRecord(member, {
      action: "updateContact",
      entityId: contact.entityId,
      notes: "Shared member note",
    }),
  );
  await concurrently(
    async () =>
      expect(
        await result(await readContactRecord(owner, "contact", { entityId: contact.entityId })),
      ).toMatchObject({ profile: { notes: "Shared member note" } }),
    async () =>
      rejected(await readContactRecord(outsider, "contact", { entityId: contact.entityId }), [
        "Private contact",
      ]),
    async () =>
      expect(
        (
          await anonymous.get("/api/v1/contacts/record", {
            params: { organizationId: owner.organizationId, entityId: contact.entityId },
          })
        ).status(),
      ).toBe(401),
    async () =>
      rejected(
        await outsider.request.get("/api/v1/contacts/record", {
          params: { organizationId: owner.organizationId, entityId: contact.entityId },
        }),
        ["Private contact"],
      ),
    async () =>
      rejected(
        await writeContactRecord(outsider, {
          action: "updateContact",
          entityId: contact.entityId,
          notes: "Changed",
        }),
      ),
  );
  await result(
    await owner.request.post("/api/v1/contacts/mutations", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        action: "archive",
        entityId: contact.entityId,
        archived: true,
      },
    }),
  );
  await concurrently(
    async () => expect(await result(await readContactRecord(owner, "contacts"))).toEqual([]),
    async () =>
      expect(
        await result(await readContactRecord(owner, "contacts", { archived: "archived" })),
      ).toMatchObject([{ contact: { entityId: contact.entityId } }]),
  );
});
