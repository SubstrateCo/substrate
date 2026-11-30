import { organizationApps } from "../../core/apps/schema";
import { AppDisabledError, ValidationError } from "../../errors";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database";
import { mcpFixture } from "../../testing/mcp";
import { rejection } from "../../testing/rejection";
import { dmTurn } from "../../testing/turns";
import { messageEntityReferences } from "../context/schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function tools() {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const call = <K extends Parameters<typeof fixture.call>[0]>(
    tool: K,
    input: Parameters<typeof fixture.call>[1],
  ) => fixture.call(tool, input, turn);
  const contact = async (displayName: string) =>
    String(
      (await call("create_contact", { requestId: crypto.randomUUID(), displayName })).record
        .entityId,
    );
  const interaction = async (contactEntityId: string, input: Record<string, string> = {}) =>
    String(
      (
        await call("create_interaction", {
          requestId: crypto.randomUUID(),
          contactEntityId,
          kind: "call",
          occurredAt: "2026-11-02T10:00:00.000Z",
          endedAt: "2026-11-02T10:30:00.000Z",
          summary: "Intro call",
          ...input,
        })
      ).record.entityId,
    );
  const crmOff = () =>
    f.db
      .update(organizationApps)
      .set({ enabled: false })
      .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "crm")));
  return { ...fixture, call, contact, interaction, crmOff };
}

test("contacts and interactions work without the CRM app, and accounts say why they do not", async () => {
  const { call, contact, interaction, crmOff } = await tools();
  const northwind = (
    await call("create_crm_account", { requestId: crypto.randomUUID(), name: "Northwind" })
  ).record.entityId;
  await crmOff();

  const ada = await contact("Ada Park");
  await contact("Ben Ode");
  const found = await call("list_contacts", { search: "ada" });
  expect(found.items.map((row) => row.contact)).toMatchObject([{ entityId: ada }]);
  const intro = await interaction(ada);
  expect((await call("list_interactions", { entityId: ada })).items).toMatchObject([
    { entityId: intro, summary: "Intro call" },
  ]);
  expect((await call("get_contact", { entityId: ada })).record).toMatchObject({
    profile: { displayName: "Ada Park" },
    archivedAt: null,
  });

  const withAccount = await rejection(
    call("create_contact", {
      requestId: crypto.randomUUID(),
      displayName: "Cy",
      accountEntityId: northwind,
    }),
  );
  expect(withAccount).toBeInstanceOf(ValidationError);
  expect(withAccount.message).toContain("Leave accountEntityId and title out.");
  expect((await call("list_contacts", { search: "Cy" })).items).toEqual([]);
  expect(await rejection(call("list_interactions", { entityId: northwind }))).toBeInstanceOf(
    AppDisabledError,
  );
  expect(
    (await call("list_activity", { entityId: ada })).items.map((item) => item.action),
  ).toContain("created");
  expect(await rejection(call("list_activity", { entityId: northwind }))).toBeInstanceOf(
    AppDisabledError,
  );
});

test("a contact created from a message keeps its source and details while CRM is off", async () => {
  const { call, crmOff } = await tools();
  const { reply } = await contextConversation(f);
  await crmOff();
  const input = {
    requestId: crypto.randomUUID(),
    messageId: reply.id,
    consentToContactAudience: true,
    associate: true,
    displayName: "Ada Park",
    email: "ada@example.com",
  };
  const created = await call("create_contact_from_message", input);
  expect(created.record).toMatchObject({
    profile: { displayName: "Ada Park" },
    identifiers: [{ type: "email", value: "ada@example.com" }],
  });
  const references = await f.db
    .select({
      entityId: messageEntityReferences.entityId,
      purpose: messageEntityReferences.purpose,
    })
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.messageId, reply.id));
  expect(references.map((row) => row.purpose).sort()).toEqual(["association", "source"]);
  expect(references.every((row) => row.entityId === created.entityId)).toBe(true);
  expect((await call("create_contact_from_message", input)).entityId).toBe(created.entityId);
  expect((await call("list_contacts", { search: "Ada" })).items).toHaveLength(1);
});

test("an archived contact takes no new interaction until it is restored", async () => {
  const { call, contact, interaction } = await tools();
  const ada = await contact("Ada Park");
  const archive = (archived: boolean) =>
    call("archive_contact", { requestId: crypto.randomUUID(), entityId: ada, archived });
  expect((await archive(true)).record.archivedAt).not.toBeNull();
  expect((await call("list_contacts", { search: "Ada" })).items).toEqual([]);
  expect(await rejection(interaction(ada))).toBeInstanceOf(ValidationError);
  expect((await archive(false)).record.archivedAt).toBeNull();
  expect(await interaction(ada)).toBeString();
});

test("an interaction update changes only the supplied fields and checks the merged times", async () => {
  const { call, contact, interaction } = await tools();
  const intro = await interaction(await contact("Ada Park"));
  const update = (input: Record<string, string | null>) =>
    call("update_interaction", { requestId: crypto.randomUUID(), entityId: intro, ...input });

  expect(
    (await update({ kind: "meeting", occurredAt: "2026-11-01T10:00:00Z" })).record,
  ).toMatchObject({
    kind: "meeting",
    occurredAt: "2026-11-01T10:00:00.000Z",
    endedAt: "2026-11-02T10:30:00.000Z",
    summary: "Intro call",
  });
  const reversed = await rejection(update({ occurredAt: "2026-11-03T10:00:00Z" }));
  expect(reversed).toBeInstanceOf(ValidationError);
  expect(reversed.message).toBe("The end must not precede the start.");
  expect((await update({ endedAt: null })).record).toMatchObject({
    endedAt: null,
    kind: "meeting",
  });
  expect(await rejection(update({}))).toBeInstanceOf(ValidationError);
});

test("a published interaction keeps its kind and times; only its summary changes", async () => {
  const { call } = await tools();
  const { repos, reply } = await contextConversation(f);
  const buyer = await repos.contacts.create({ displayName: "Buyer" });
  const published = await call("publish_interaction", {
    contactEntityId: buyer.entityId,
    messageId: reply.id,
    kind: "message",
    occurredAt: "2026-11-12T10:00:00Z",
    summary: "Approved summary.",
    consentToContactAudience: true,
  });
  const entityId = published.record.entityId;
  const update = (input: Record<string, string>) =>
    call("update_interaction", { requestId: crypto.randomUUID(), entityId, ...input });

  const reclassified = await rejection(update({ kind: "call" }));
  expect(reclassified).toBeInstanceOf(ValidationError);
  expect(reclassified.message).toStartWith("Only the summary of a meeting or published message");
  expect((await update({ kind: "message", summary: "Corrected." })).record).toMatchObject({
    kind: "message",
    summary: "Corrected.",
    occurredAt: "2026-11-12T10:00:00.000Z",
  });
});
