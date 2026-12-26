import { detail, mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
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
  return { ...fixture, call, contact };
}

test("contacts and companies share workspace records", async () => {
  const { call, contact } = await tools();
  const northwind = (
    await call("create_companies", {
      requestId: crypto.randomUUID(),
      records: [{ name: "Northwind" }],
    })
  ).records[0]!.recordId;

  const ada = await contact("Ada Park");
  await contact("Ben Ode");
  const found = await call("list_contacts", { query: "ada" });
  expect(found.items.map((row) => row.contact)).toMatchObject([{ entityId: ada }]);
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
  expect((await call("list_contacts", { query: "Ada" })).items).toHaveLength(1);
});

test("an archived contact stays hidden from list_contacts until restored", async () => {
  const { call, contact } = await tools();
  const ada = await contact("Ada Park");
  const archive = (archived: boolean) =>
    call("archive_records", { requestId: crypto.randomUUID(), recordIds: [ada], archived });
  const archivedAt = async () =>
    detail("contact", await call("get_record", { recordId: ada })).record.archivedAt;
  expect(await archive(true)).toEqual({ recordIds: [ada], archived: true });
  expect(await archivedAt()).not.toBeNull();
  expect((await call("list_contacts", { query: "Ada" })).items).toEqual([]);
  expect(await archive(false)).toEqual({ recordIds: [ada], archived: false });
  expect(await archivedAt()).toBeNull();
  expect((await call("list_contacts", { query: "Ada" })).items).toHaveLength(1);
});
