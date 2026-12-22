import { concurrently, rejected, result, tasks } from "../test-support/api";
import {
  createContactRecord,
  readContactRecord,
  writeContactRecord,
} from "../test-support/contacts";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a contact timeline pages through interactions with equal timestamps", async ({
  actors: { owner: sharedOwner },
  workspace,
}) => {
  const [owner] = await workspace(sharedOwner);
  const { entityId } = await createContactRecord(owner, {
    action: "createContact",
    displayName: "Customer",
  });
  const occurredAt = "2026-11-12T12:00:00.000Z";
  const ids = [];
  for (const summary of ["Introduction", "Questions"]) {
    const interaction = await createContactRecord(owner, {
      action: "createInteraction",
      participants: [entityId],
      kind: "call",
      occurredAt,
      summary,
    });
    ids.push(interaction.entityId);
  }
  const [first, second] = ids.sort().reverse();
  const query = { entityId, limit: "1" };
  expect(await result(await readContactRecord(owner, "timeline", query))).toMatchObject([
    { entityId: first },
  ]);
  expect(
    await result(
      await readContactRecord(owner, "timeline", {
        ...query,
        beforeOccurredAt: occurredAt,
        beforeEntityId: first!,
      }),
    ),
  ).toMatchObject([{ entityId: second }]);
});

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

test("Contacts owns profiles and Context owns interactions, shared with members and isolated from other organizations", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const contact = await createContactRecord(owner, {
    action: "createContact",
    displayName: "Private contact",
  });
  const interaction = await createContactRecord(owner, {
    action: "createInteraction",
    participants: [contact.entityId],
    kind: "call",
    occurredAt: "2026-11-12T12:00:00.000Z",
    summary: "Private call summary",
  });
  await concurrently(
    async () =>
      expect(
        await result(await readContactRecord(owner, "contact", { entityId: contact.entityId })),
      ).toMatchObject({ profile: { entityId: contact.entityId, displayName: "Private contact" } }),
    async () =>
      expect(
        await result(
          await readContactRecord(owner, "interactions", { contactEntityId: contact.entityId }),
        ),
      ).toMatchObject([{ entityId: interaction.entityId, summary: "Private call summary" }]),
    async () =>
      expect(
        await result(await readContactRecord(member, "contact", { entityId: contact.entityId })),
      ).toMatchObject({ profile: { displayName: "Private contact" }, level: "edit" }),
  );
  await result(
    await writeContactRecord(member, {
      action: "updateInteraction",
      entityId: interaction.entityId,
      summary: "Corrected call summary",
    }),
  );
  await concurrently(
    async () =>
      expect(
        await result(
          await readContactRecord(owner, "interactions", { contactEntityId: contact.entityId }),
        ),
      ).toMatchObject([{ entityId: interaction.entityId, summary: "Corrected call summary" }]),
    async () =>
      rejected(await readContactRecord(outsider, "contact", { entityId: contact.entityId }), [
        "Private contact",
      ]),
    async () =>
      rejected(
        await readContactRecord(outsider, "interactions", { contactEntityId: contact.entityId }),
        ["Corrected call summary"],
      ),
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
          action: "updateInteraction",
          entityId: interaction.entityId,
          summary: "Changed",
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
