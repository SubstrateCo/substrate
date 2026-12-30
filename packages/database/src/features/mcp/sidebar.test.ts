import { realtimeKeys } from "@substrate/contracts/realtime";
import { sidebarRecordTypes } from "@substrate/contracts/records";

import { userAgents } from "../../core/actors/user-agents.schema";
import { recordSidebarRepository } from "../../core/record-sidebar/repository";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { mcpFixture } from "../../testing/agent-work/mcp";
import { unexpectedFileReader } from "../../testing/agent-work/tool-execution";
import { dmTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { executeOwnerInstruction } from "./execution/execution";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { actorEntityId, organizationId });

for (const recordType of sidebarRecordTypes) {
  test(`${recordType}: an agent groups its owner's records in one replay-safe batch`, async () => {
    const x = await mcpFixture(f);
    const turn = dmTurn(x.dm.id);
    const a = await recordFixtures[recordType](context());
    const b = await recordFixtures[recordType](context());
    const input = {
      requestId: crypto.randomUUID(),
      recordType,
      updates: [{ action: "move", recordIds: [a.entityId, b.entityId], section: " Work " }],
    };
    const written = await executeOwnerInstruction(
      f.db,
      x.owner,
      { ...x.agentIdentity, installationId: x.agent.identity.installationId },
      "update_sidebar_sections",
      input,
      await x.turn(turn),
      unexpectedFileReader,
    );
    expect(written.hints).toContainEqual({
      audience: realtimeKeys.actor(f.orgA, f.alice),
      domain: "record-sidebar",
    });
    const result = await x.call("update_sidebar_sections", input, turn);
    expect(written.result).toMatchObject({ output: result });
    expect(result.records).toMatchObject([
      {
        action: "move",
        section: { name: "Work", created: true },
        recordIds: [a.entityId, b.entityId],
      },
    ]);
    const personal = await recordSidebarRepository(context()).get(recordType);
    const section = personal.sections[0]!;
    expect(personal.items.map(({ sectionId }) => sectionId)).toEqual([section.id, section.id]);
    expect(await recordSidebarRepository(context(f.bob)).get(recordType)).toEqual({
      sections: [],
      items: [],
    });
    expect(
      (await recordSidebarRepository(context(x.agent.actorId)).get(recordType)).sections,
    ).toEqual([]);
    expect(await x.call("list_sidebar_sections", { recordType }, turn)).toEqual({
      sections: [
        {
          ...section,
          records: [
            { id: a.entityId, name: a.title },
            { id: b.entityId, name: b.title },
          ],
        },
      ],
    });
  });
}

test("record groups support ordered edits and dissolve without deleting their records", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const a = await recordFixtures.interface(context());
  const b = await recordFixtures.interface(context());
  await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      recordType: "interface",
      updates: [
        { action: "move", recordIds: [a.entityId], section: "First" },
        { action: "move", recordIds: [b.entityId], section: "Second" },
      ],
    },
    turn,
  );
  await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      recordType: "interface",
      updates: [{ action: "rename", section: "second", name: "Reading", position: 1 }],
    },
    turn,
  );
  expect(
    (await recordSidebarRepository(context()).get("interface")).sections.map(({ name }) => name),
  ).toEqual(["Reading", "First"]);
  await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      recordType: "interface",
      updates: [{ action: "reorder", section: "Reading", position: 9 }],
    },
    turn,
  );
  expect(
    (await recordSidebarRepository(context()).get("interface")).sections.map(({ name }) => name),
  ).toEqual(["First", "Reading"]);
  await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      recordType: "interface",
      updates: [{ action: "delete", section: "first" }],
    },
    turn,
  );
  const sidebar = await recordSidebarRepository(context()).get("interface");
  expect(sidebar.sections.map(({ name }) => name)).toEqual(["Reading"]);
  expect(sidebar.items.find(({ id }) => id === a.entityId)?.sectionId).toBeNull();
  expect(sidebar.items.find(({ id }) => id === b.entityId)?.sectionId).toBe(
    sidebar.sections[0]!.id,
  );
  expect(await x.call("get_records", { recordId: a.entityId }, turn)).toMatchObject({
    recordId: a.entityId,
  });
});

test("record grouping rejects hidden, foreign, wrong-type and archived records atomically", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const own = await recordFixtures.interface(context());
  const hidden = await recordFixtures.interface(context(f.bob));
  const foreign = await recordFixtures.interface(context(f.outsider, f.orgB));
  const wrong = await recordFixtures.contact(context());
  for (const record of [hidden, foreign, wrong]) {
    expect(
      await rejection(
        x.call(
          "update_sidebar_sections",
          {
            requestId: crypto.randomUUID(),
            recordType: "interface",
            updates: [
              { action: "move", recordIds: [own.entityId, record.entityId], section: "Work" },
            ],
          },
          turn,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  await x.call(
    "archive_records",
    { requestId: crypto.randomUUID(), recordIds: [own.entityId], archived: true },
    turn,
  );
  expect(
    await rejection(
      x.call(
        "update_sidebar_sections",
        {
          requestId: crypto.randomUUID(),
          recordType: "interface",
          updates: [{ action: "move", recordIds: [own.entityId], section: "Work" }],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await recordSidebarRepository(context()).get("interface")).sections).toEqual([]);
});

test("record grouping app restrictions also apply to group-only writes and cached receipts", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const table = await recordFixtures.table(context());
  const input = {
    requestId: crypto.randomUUID(),
    recordType: "table",
    updates: [{ action: "move", recordIds: [table.entityId], section: "Work" }],
  };
  await x.call("update_sidebar_sections", input, turn);
  await f.db
    .update(userAgents)
    .set({ disabledApps: ["tables"] })
    .where(eq(userAgents.id, x.agent.agentId));
  for (const attempt of [
    () => x.call("list_sidebar_sections", { recordType: "table" }, turn),
    () => x.call("update_sidebar_sections", input, turn),
    () =>
      x.call(
        "update_sidebar_sections",
        {
          requestId: crypto.randomUUID(),
          recordType: "table",
          updates: [{ action: "rename", section: "Work", name: "Changed" }],
        },
        turn,
      ),
  ])
    expect(await rejection(attempt())).toBeInstanceOf(AppDisabledError);
  expect(
    (await recordSidebarRepository(context()).get("table")).sections.map(({ name }) => name),
  ).toEqual(["Work"]);
});

test("a late group error rolls back earlier record moves", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const record = await recordFixtures.interface(context());
  expect(
    await rejection(
      x.call(
        "update_sidebar_sections",
        {
          requestId: crypto.randomUUID(),
          recordType: "interface",
          updates: [
            { action: "move", recordIds: [record.entityId], section: "Temporary" },
            { action: "rename", section: "Missing", name: "No" },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  const sidebar = await recordSidebarRepository(context()).get("interface");
  expect(sidebar.sections).toEqual([]);
  expect(sidebar.items).toEqual([{ id: record.entityId, sectionId: null, sidebarSortKey: null }]);
});

test("record grouping only needs view access and preserves order when placing and ungrouping", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const a = await recordFixtures.interface(context(f.bob));
  const b = await recordFixtures.interface(context(f.bob));
  for (const record of [a, b])
    await f.forActor(f.bob).transaction((repos) =>
      repos.permissions.grant({
        entityId: record.entityId,
        actorEntityId: f.alice,
        level: "view",
      }),
    );
  const group = {
    requestId: crypto.randomUUID(),
    recordType: "interface",
    updates: [{ action: "move", recordIds: [a.entityId, b.entityId], section: "Reading" }],
  };
  await x.call("update_sidebar_sections", group, turn);
  await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      recordType: "interface",
      updates: [
        { action: "move", recordIds: [b.entityId], section: "reading", afterRecordId: null },
      ],
    },
    turn,
  );
  expect(await x.call("list_sidebar_sections", { recordType: "interface" }, turn)).toMatchObject({
    sections: [{ name: "Reading", records: [{ id: b.entityId }, { id: a.entityId }] }],
  });
  await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      recordType: "interface",
      updates: [{ action: "move", recordIds: [b.entityId], section: null }],
    },
    turn,
  );
  expect(await x.call("list_sidebar_sections", { recordType: "interface" }, turn)).toMatchObject({
    sections: [{ name: "Reading", records: [{ id: a.entityId }] }],
  });
  expect((await recordSidebarRepository(context(f.bob)).get("interface")).sections).toEqual([]);
  await f
    .forActor(f.bob)
    .transaction((repos) =>
      repos.permissions.revoke({ entityId: a.entityId, actorEntityId: f.alice }),
    );
  expect(await x.call("list_sidebar_sections", { recordType: "interface" }, turn)).toMatchObject({
    sections: [{ name: "Reading", records: [] }],
  });
  expect(await rejection(x.call("update_sidebar_sections", group, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
});
