import { contextConversation } from "../../../testing/context";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();
const period = {
  organizationId: "org-a",
  from: "2026-11-01T00:00:00.000Z",
  until: "2026-12-01T00:00:00.000Z",
  timeZone: "UTC",
};

test("people interaction counts support editable comparisons and inclusive ranges", async () => {
  const repo = f.forActor(f.alice);
  for (const count of [1, 2, 3]) {
    const contact = await repo.contacts.create({ displayName: `Contact ${count}` });
    for (let index = 0; index < count; index++)
      await repo.contactInteractions.createInteraction({
        participants: [contact.entityId],
        kind: "note",
        occurredAt: new Date("2026-11-10T12:00:00Z"),
        summary: "Follow up",
      });
  }
  for (const [countOperator, count, countUntil, expected] of [
    ["less than", 2, undefined, [1]],
    ["equal to", 2, undefined, [2]],
    ["greater than", 2, undefined, [3]],
    ["between", 1, 2, [1, 2]],
    ["equal to", 0, undefined, []],
  ] as const) {
    const result = await repo.contactInteractions.workspaceDirectory({
      ...period,
      type: "people",
      countOperator,
      count,
      countUntil,
      sort: "count",
    });
    expect(result.items.map((row) => row.count).sort((a, b) => a - b)).toEqual([...expected]);
  }
  await rejection(
    repo.contactInteractions.workspaceDirectory({
      ...period,
      type: "people",
      countOperator: "between",
      count: 3,
      countUntil: 1,
    }),
  );
  for (const invalid of [
    { countOperator: "equal to" as const, count: -1 },
    { countOperator: "equal to" as const, count: 1.5 },
    { countOperator: "equal to" as const },
    { countOperator: "between" as const, count: 1 },
    { count: 2 },
  ])
    await rejection(
      repo.contactInteractions.workspaceDirectory({
        ...period,
        type: "people",
        ...invalid,
      }),
    );
});

test("interaction directories and profiles show workspace companies and do not duplicate explicit links", async () => {
  const owner = f.forActor(f.alice),
    member = f.forActor(f.bob);
  const account = await owner.companies.createCompany({ name: "Northstar" });
  const contact = await owner.contacts.create({ displayName: "Maya Chen" });
  await owner.contacts.setAffiliation({
    companyEntityId: account.entityId,
    contactEntityId: contact.entityId,
    title: "Founder",
    isPrimary: true,
  });
  const interaction = await owner.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date("2026-11-10T12:00:00Z"),
    summary: "Pilot",
  });
  await owner.links.create({ entityId: interaction.entityId, otherEntityId: account.entityId });
  expect(
    (await owner.contactInteractions.workspaceDirectory({ ...period, type: "companies" })).items,
  ).toMatchObject([{ name: "Northstar", count: 1, contacts: 1 }]);
  expect(
    (await member.contactInteractions.workspaceDirectory({ ...period, type: "people" })).items,
  ).toMatchObject([{ name: "Maya Chen", count: 1 }]);
  // Companies are shared with every member, like contacts.
  expect(
    (await member.contactInteractions.workspaceDirectory({ ...period, type: "companies" })).items,
  ).toMatchObject([{ name: "Northstar", count: 1, contacts: 1 }]);
  expect(
    (await member.contactInteractions.workspaceProfile(contact.entityId, "person")).connections,
  ).toMatchObject([{ entityId: account.entityId, title: "Northstar" }]);
  expect((await member.contactInteractions.workspaceRecord(interaction.entityId)).links).toEqual([
    {
      entityId: account.entityId,
      entityType: "company",
      title: "Northstar",
      relation: "related_to",
      direction: "none",
      archived: false,
      location: null,
    },
  ]);
  expect(
    (
      await member.contactInteractions.workspaceTimeline({
        ...period,
        companyEntityId: account.entityId,
      })
    ).items,
  ).toHaveLength(1);
});

test("linked interaction records carry their location and come newest first", async () => {
  const repo = f.forActor(f.alice);
  const contact = await repo.contacts.create({ displayName: "Buyer" });
  const interaction = await repo.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "note",
    occurredAt: new Date("2026-11-10T12:00:00Z"),
    summary: "Original",
  });
  const other = await repo.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date("2026-11-11T12:00:00Z"),
    summary: "Follow-up",
  });
  const project = await repo.projects.create({ name: "Launch" });
  const task = await repo.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  await repo.links.create({ entityId: interaction.entityId, otherEntityId: task.entityId });
  await repo.links.create({ entityId: interaction.entityId, otherEntityId: other.entityId });
  const links = (await repo.contactInteractions.workspaceRecord(interaction.entityId)).links;
  // The newest link comes first.
  expect(links.map((row) => row.entityId)).toEqual([other.entityId, task.entityId]);
  expect([...links].sort((a, b) => a.entityId.localeCompare(b.entityId))).toEqual(
    [
      {
        entityId: task.entityId,
        entityType: "task" as const,
        title: "Ship",
        relation: "related_to",
        direction: "none" as const,
        archived: false,
        location: project.entityId,
      },
      {
        entityId: other.entityId,
        entityType: "contact_interaction" as const,
        title: "Follow-up",
        relation: "related_to",
        direction: "none" as const,
        archived: false,
        // An interaction is a root record: no contact holds it.
        location: null,
      },
    ].sort((a, b) => a.entityId.localeCompare(b.entityId)),
  );
});

test("company interaction scope combines affiliations and links once and supports linked-only", async () => {
  const repo = f.forActor(f.alice);
  const account = await repo.companies.createCompany({ name: "Customer" });
  const affiliated = await repo.contacts.create({ displayName: "Buyer" });
  const other = await repo.contacts.create({ displayName: "Advisor" });
  await repo.contacts.setAffiliation({
    companyEntityId: account.entityId,
    contactEntityId: affiliated.entityId,
    title: "Buyer",
    isPrimary: true,
  });
  const records = [];
  for (const contactEntityId of [
    affiliated.entityId,
    affiliated.entityId,
    other.entityId,
    other.entityId,
  ]) {
    records.push(
      await repo.contactInteractions.createInteraction({
        participants: [contactEntityId],
        kind: "note",
        occurredAt: new Date("2026-11-10T12:00:00Z"),
        summary: "Context",
      }),
    );
  }
  for (const record of [records[1]!, records[2]!])
    await repo.links.create({ entityId: record.entityId, otherEntityId: account.entityId });
  const expected = records
    .slice(0, 3)
    .map((row) => row.entityId)
    .sort();
  const input = { ...period, companyEntityId: account.entityId };
  expect(
    (await repo.contactInteractions.workspaceTimeline(input)).items
      .map((row) => row.entityId)
      .sort(),
  ).toEqual(expected);
  expect(
    (await repo.contactRecords.timeline(account.entityId)).map((row) => row.entityId).sort(),
  ).toEqual(expected);
  const linked = records
    .slice(1, 3)
    .map((row) => row.entityId)
    .sort();
  expect(
    (await repo.contactInteractions.workspaceTimeline({ ...input, scope: "linked" })).items
      .map((row) => row.entityId)
      .sort(),
  ).toEqual(linked);
  expect(
    (await repo.contactRecords.timeline(account.entityId, { mode: "linked" }))
      .map((row) => row.entityId)
      .sort(),
  ).toEqual(linked);
  expect(
    (await repo.contactInteractions.workspaceDirectory({ ...period, type: "companies" })).items,
  ).toMatchObject([{ entityId: account.entityId, count: 3, contacts: 2 }]);

  await repo.contacts.removeAffiliation(affiliated.entityId, account.entityId);
  expect((await repo.companies.getCompany(account.entityId)).contacts).toEqual([]);
  expect(
    (await repo.contactInteractions.workspaceTimeline(input)).items
      .map((row) => row.entityId)
      .sort(),
  ).toEqual(linked);
  const personal = await repo.contactInteractions.workspaceTimeline({
    ...period,
    contactEntityId: affiliated.entityId,
  });
  expect(personal.items.map((row) => row.entityId).sort()).toEqual(
    records
      .slice(0, 2)
      .map((row) => row.entityId)
      .sort(),
  );
});

test("all-time timeline and repeat directory include older records but profile IDs cannot cross types or organizations", async () => {
  const repo = f.forActor(f.bob);
  const contact = await repo.contacts.create({ displayName: "Alex" });
  for (const occurredAt of ["2026-10-01T12:00:00Z", "2026-11-10T12:00:00Z"])
    await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "note",
      occurredAt: new Date(occurredAt),
      summary: "Context",
    });
  expect(
    (
      await repo.contactInteractions.workspaceDirectory({
        ...period,
        type: "people",
        repeat: "true",
      })
    ).items,
  ).toHaveLength(0);
  expect(
    (
      await repo.contactInteractions.workspaceDirectory({
        ...period,
        type: "people",
        repeat: "true",
        allTime: "true",
      })
    ).items,
  ).toMatchObject([{ count: 2 }]);
  expect(
    (
      await repo.contactInteractions.workspaceTimeline({
        ...period,
        allTime: "true",
        contactEntityId: contact.entityId,
      })
    ).items,
  ).toHaveLength(2);
  await rejection(repo.contactInteractions.workspaceProfile(contact.entityId, "company"));
  await rejection(
    f.forActor(f.outsider, f.orgB).contactInteractions.workspaceProfile(contact.entityId, "person"),
  );
});

test("published interactions are counted and filtered by their origin", async () => {
  const { repos, reply } = await contextConversation(f);
  const contact = await repos.contacts.create({ displayName: "Maya Chen" });
  const occurredAt = "2026-11-12T12:00:00.000Z";
  const manual = await repos.contactInteractions.createInteraction({
    participants: [contact.entityId],
    kind: "call",
    occurredAt: new Date(occurredAt),
    summary: "Manual call",
  });
  const published = await (
    await f.forSession("alice")
  ).contactInteractions.publishInteraction({
    participants: [contact.entityId],
    kind: "message",
    summary: "Published summary",
    occurredAt,
    messageId: reply.id,
    consentToContactAudience: true,
  });
  expect((await repos.contactInteractions.workspaceActivity(period)).summary).toMatchObject({
    total: 2,
    published: 1,
  });
  const timeline = (origin: "manual" | "message_publication") =>
    repos.contactInteractions.workspaceTimeline({ ...period, origin });
  expect((await timeline("message_publication")).items.map((row) => row.entityId)).toEqual([
    published.result.entityId,
  ]);
  expect((await timeline("manual")).items.map((row) => row.entityId)).toEqual([manual.entityId]);
});

test("directory pagination has a stable tie break and filters before paging", async () => {
  const repo = f.forActor(f.bob);
  for (const displayName of ["Alice", "Maya", "Zoe"]) {
    const contact = await repo.contacts.create({ displayName });
    await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "note",
      occurredAt: new Date("2026-11-10T12:00:00Z"),
      summary: "Context",
    });
  }
  const input = { ...period, type: "people" as const, pageSize: 2, sort: "name" as const };
  const first = await repo.contactInteractions.workspaceDirectory(input);
  expect(first.items.map((row) => row.name)).toEqual(["Alice", "Maya"]);
  expect(first.more).toBe(true);
  const next = await repo.contactInteractions.workspaceDirectory({ ...input, offset: 2 });
  expect(next.items.map((row) => row.name)).toEqual(["Zoe"]);
  expect(next.more).toBe(false);
  const filtered = await repo.contactInteractions.workspaceDirectory({ ...input, search: "Zoe" });
  expect(filtered.items.map((row) => row.name)).toEqual(["Zoe"]);
});
