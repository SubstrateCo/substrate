import { ValidationError } from "../../../errors";
import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messageEntityReferences } from "../../context/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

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
      (
        await call("create_contacts", {
          requestId: crypto.randomUUID(),
          records: [{ displayName }],
        })
      ).records[0]!.recordId,
    );
  const interaction = async (contactEntityId: string, input: Record<string, string> = {}) =>
    String(
      (
        await call("create_interactions", {
          requestId: crypto.randomUUID(),
          records: [
            {
              participants: [contactEntityId],
              kind: "call",
              occurredAt: "2026-11-02T10:00:00.000Z",
              endedAt: "2026-11-02T10:30:00.000Z",
              summary: "Intro call",
              ...input,
            },
          ],
        })
      ).records[0]!.recordId,
    );
  return { ...fixture, call, contact, interaction };
}

test("contacts, companies and interactions share workspace records", async () => {
  const { call, contact, interaction } = await tools();
  const northwind = (
    await call("create_companies", {
      requestId: crypto.randomUUID(),
      records: [{ name: "Northwind" }],
    })
  ).records[0]!.recordId;

  const ada = await contact("Ada Park");
  await contact("Ben Ode");
  const found = await call("list_contacts", { search: "ada" });
  expect(found.items.map((row) => row.contact)).toMatchObject([{ entityId: ada }]);
  const intro = await interaction(ada);
  expect((await call("list_interactions", { entityId: ada })).items).toMatchObject([
    { entityId: intro, summary: "Intro call" },
  ]);
  expect(detail("contact", await call("get_record", { recordId: ada })).record).toMatchObject({
    profile: { displayName: "Ada Park" },
    archivedAt: null,
  });

  const withCompany = await call("create_contacts", {
    requestId: crypto.randomUUID(),
    records: [{ displayName: "Cy", companyEntityId: northwind, title: "Buyer" }],
  });
  expect(withCompany.records[0]!.detail.record).toMatchObject({
    affiliations: [{ affiliation: { companyEntityId: northwind, title: "Buyer" } }],
  });
  const cyIntro = await interaction(withCompany.records[0]!.recordId);
  expect((await call("list_interactions", { entityId: northwind })).items).toMatchObject([
    { entityId: cyIntro },
  ]);
  expect(
    (await call("list_activity", { recordId: ada })).items.map((item) => item.action),
  ).toContain("created");
  expect(
    (await call("list_activity", { recordId: northwind })).items.map((item) => item.action),
  ).toContain("created");
});

test("a contact created from a message keeps its source and details", async () => {
  const { call } = await tools();
  const { reply } = await contextConversation(f);
  const input = {
    requestId: crypto.randomUUID(),
    records: [
      {
        sourceMessageId: reply.id,
        associate: true,
        displayName: "Ada Park",
        email: "ada@example.com",
      },
    ],
  };
  const created = await call("create_contacts", input);
  expect(created.records[0]!.detail.record).toMatchObject({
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
  expect(references.every((row) => row.entityId === created.records[0]!.recordId)).toBe(true);
  expect(await call("create_contacts", input)).toEqual(created);
  expect((await call("list_contacts", { search: "Ada" })).items).toHaveLength(1);
});

test("an archived contact takes no new interaction until it is restored", async () => {
  const { call, contact, interaction } = await tools();
  const ada = await contact("Ada Park");
  const archive = (archived: boolean) =>
    call("archive_records", { requestId: crypto.randomUUID(), recordIds: [ada], archived });
  const archivedAt = async () =>
    detail("contact", await call("get_record", { recordId: ada })).record.archivedAt;
  expect(await archive(true)).toEqual({ recordIds: [ada], archived: true });
  expect(await archivedAt()).not.toBeNull();
  expect((await call("list_contacts", { search: "Ada" })).items).toEqual([]);
  expect(await rejection(interaction(ada))).toBeInstanceOf(ValidationError);
  expect(await archive(false)).toEqual({ recordIds: [ada], archived: false });
  expect(await archivedAt()).toBeNull();
  expect(await interaction(ada)).toBeString();
});

test("an interaction update changes only the supplied fields and checks the merged times", async () => {
  const { call, contact, interaction } = await tools();
  const intro = await interaction(await contact("Ada Park"));
  const update = (input: Record<string, string | null>) =>
    call("update_interactions", {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: intro, changes: input }],
    }).then((result) => result.records[0]!.detail);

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
  expect((await rejection(update({}))).message).toContain("Supply at least one change");
});

test("a published interaction keeps its kind and times; only its summary changes", async () => {
  const { call } = await tools();
  const { repos, reply } = await contextConversation(f);
  const buyer = await repos.contacts.create({ displayName: "Buyer" });
  const published = await call("create_interactions", {
    requestId: crypto.randomUUID(),
    records: [
      {
        participants: [buyer.entityId],
        sourceMessageId: reply.id,
        kind: "message",
        occurredAt: "2026-11-12T10:00:00Z",
        summary: "Approved summary.",
      },
    ],
  });
  const entityId = published.records[0]!.recordId;
  const update = (input: Record<string, string>) =>
    call("update_interactions", {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: entityId, changes: input }],
    }).then((result) => result.records[0]!.detail);

  const reclassified = await rejection(update({ kind: "call" }));
  expect(reclassified).toBeInstanceOf(ValidationError);
  expect(reclassified.message).toStartWith("Only the summary of a meeting or published message");
  expect((await update({ kind: "message", summary: "Corrected." })).record).toMatchObject({
    kind: "message",
    summary: "Corrected.",
    occurredAt: "2026-11-12T10:00:00.000Z",
  });
});
