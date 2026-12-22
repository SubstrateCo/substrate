import { realtimeKeys } from "@substrate/contracts/realtime";

import { RepositoryContext } from "../../core/repository-context";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { listActivity } from "./activity";
import { entityActivity } from "./schema";
import { expect, test } from "bun:test";

const f = setupDatabase();
const activity = (id: string) =>
  listActivity(new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }), id);
test("company activity records real changes once and stores field names, not snapshots", async () => {
  const a = f.forActor(f.alice);
  const input = { name: "Business", requestId: crypto.randomUUID() };
  const account = await a.companies.createCompany(input);
  await a.companies.createCompany(input);
  await a.companies.updateCompany(account.entityId, { name: "Business" });
  expect((await activity(account.entityId)).items.map((row) => row.action)).toEqual(["created"]);
  await a.companies.updateCompany(account.entityId, {
    name: "Business",
    summary: "Confidential summary content",
  });
  await a.companies.archiveCompany(account.entityId, true);
  await a.companies.archiveCompany(account.entityId, true);
  await a.companies.archiveCompany(account.entityId, false);
  await a.companies.archiveCompany(account.entityId, false);
  const rows = (await activity(account.entityId)).items;
  for (const action of ["created", "updated", "archived", "restored"])
    expect(rows.filter((row) => row.action === action)).toHaveLength(1);
  expect(rows.find((row) => row.action === "updated")?.changedFields).toEqual(["summary"]);
  expect(JSON.stringify(rows)).not.toContain("Confidential summary content");
});

test("a caller rollback removes company activity with the record", async () => {
  await rejection(
    f.forActor(f.alice).transaction(async (repos) => {
      await repos.companies.createCompany({ name: "Rolled back" });
      throw new Error("abort");
    }),
  );
  expect(await f.db.select().from(entityActivity)).toEqual([]);
  expect(await f.forActor(f.alice).companies.listCompanies()).toEqual([]);
});

test("contact detail and interaction wrappers record changes without duplicate no-ops", async () => {
  const a = f.forActor(f.alice);
  const contact = await a.contacts.createContact({ displayName: "Customer" });
  const input = {
    organizationId: f.orgA,
    contactEntityId: contact.entityId,
    action: "addIdentifier" as const,
    type: "email" as const,
    value: "buyer@example.com",
  };
  const identifier = await a.contacts.mutateContactDetail(input);
  if (!("id" in identifier)) throw new Error("Expected an identifier result.");
  await a.contacts.mutateContactDetail({ ...input, action: "updateIdentifier", id: identifier.id });
  const interaction = await a.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    summary: "Called customer",
    occurredAt: new Date(),
  });
  await a.contactInteractions.updateInteraction(interaction.entityId, {
    summary: "Corrected summary",
  });
  await a.contactInteractions.updateInteraction(interaction.entityId, {
    summary: "Corrected summary",
  });
  const rows = (await activity(contact.entityId)).items;
  expect(
    rows.filter((row) => row.action === "updated" && row.changedFields.includes("identifier")),
  ).toHaveLength(1);
  expect(rows.filter((row) => row.action === "interaction_created")).toHaveLength(1);
  expect(rows.filter((row) => row.action === "interaction_updated")).toHaveLength(1);
  await a.contactInteractions.deleteInteraction(interaction.entityId);
  expect(
    (await activity(contact.entityId)).items.filter((row) => row.action === "interaction_deleted"),
  ).toHaveLength(1);
  expect(JSON.stringify(await f.db.select().from(entityActivity))).not.toContain(
    "buyer@example.com",
  );
});

test("publication and follow-up request retries append only one event, with independently hidden task context", async () => {
  const { repos, reply, project } = await contextConversation(f);
  const contact = await repos.contacts.createContact({ displayName: "Customer" });
  const alice = await f.forSession("alice");
  const input = {
    participants: [contact.entityId],
    kind: "message" as const,
    summary: "Approved summary",
    occurredAt: new Date().toISOString(),
    messageId: reply.id,
    consentToContactAudience: true as const,
  };
  await alice.contactInteractions.publishInteraction(input);
  await alice.contactInteractions.publishInteraction(input);
  const followup = {
    entityId: contact.entityId,
    projectEntityId: project.entityId,
    requestId: crypto.randomUUID(),
    title: "Private task label",
    consentToTaskAudience: true as const,
  };
  await repos.contactRecords.createFollowUp(followup);
  await repos.contactRecords.createFollowUp(followup);
  const rows = (await activity(contact.entityId)).items;
  expect(rows.filter((row) => row.action === "interaction_created")).toHaveLength(1);
  expect(rows.filter((row) => row.action === "follow_up_created")).toHaveLength(1);
  const bob = await listActivity(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob }),
    contact.entityId,
  );
  expect(bob.items.filter((row) => row.action === "follow_up_created")).toEqual([]);
  expect(JSON.stringify(bob)).not.toContain("Private task label");
  expect(JSON.stringify(rows)).not.toContain(reply.id);
});

test("a non-admin can revoke their own grant without losing the committed activity", async () => {
  const b = f.forActor(f.bob);
  const project = await b.projects.create({ name: "Business" });
  await b.projects.share(project.entityId, f.alice, "owner");
  await b.projects.revoke(project.entityId, f.bob);
  expect(await rejection(b.projects.get(project.entityId))).toMatchObject({
    name: "AccessDeniedError",
  });
  const event = (await activity(project.entityId)).items.find((row) => row.action === "unshared");
  expect(event?.actor).toEqual({ type: "human", displayName: "Bob", image: null });
});

test("contact profile, detail and interaction mutations publish data-less committed contact hints", async () => {
  const a = f.forActor(f.alice);
  const created = await a.transaction((repos) =>
    repos.contacts.createContact({ displayName: "Customer" }),
  );
  const contact = created.result;
  const expected = expect.objectContaining({
    audience: realtimeKeys.entity(f.orgA, contact.entityId),
    domain: "records",
    entityType: "contact",
    entityId: contact.entityId,
    location: null,
    aspects: expect.arrayContaining(["detail"]),
  });
  expect(created.hints).toContainEqual(expected);
  const profile = await a.transaction((repos) =>
    repos.contacts.updateContact(contact.entityId, { notes: "Private contact note" }),
  );
  expect(profile.hints).toContainEqual(expected);
  const detail = await a.transaction((repos) =>
    repos.contacts.mutateContactDetail({
      organizationId: f.orgA,
      action: "addUrl",
      contactEntityId: contact.entityId,
      url: "https://private-customer.example.test",
    }),
  );
  expect(detail.hints).toContainEqual(expected);
  const interaction = await a.transaction((repos) =>
    repos.contactInteractions.createInteraction({
      participants: [contact.entityId],
      summary: "Private call summary",
      kind: "call",
      occurredAt: new Date(),
    }),
  );
  expect(interaction.hints).toContainEqual(expected);
  const updated = await a.transaction((repos) =>
    repos.contactInteractions.updateInteraction(interaction.result.entityId, {
      summary: "Updated private call summary",
    }),
  );
  expect(updated.hints).toContainEqual(expected);
  const deleted = await a.transaction((repos) =>
    repos.contactInteractions.deleteInteraction(interaction.result.entityId),
  );
  expect(deleted.hints).toContainEqual(expected);
  const hints = JSON.stringify([
    created.hints,
    profile.hints,
    detail.hints,
    interaction.hints,
    updated.hints,
    deleted.hints,
  ]);
  for (const secret of [
    "Private contact note",
    "private-customer.example.test",
    "Private call summary",
  ])
    expect(hints).not.toContain(secret);
});
