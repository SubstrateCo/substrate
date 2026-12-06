import { measureDatabaseWork } from "../../../measurement";
import { fourAtATime } from "../../../testing/concurrent";
import { setupDatabase } from "../../../testing/database/database";
import { describe, expect, test } from "bun:test";

const f = setupDatabase();
const period = {
  organizationId: "org-a",
  from: "2026-11-01T00:00:00.000Z",
  until: "2026-12-01T00:00:00.000Z",
  timeZone: "America/New_York",
};

describe("interaction workspace", () => {
  test("includes the start boundary and counts only recorded meeting and call duration", async () => {
    const repo = f.forActor(f.bob);
    const contact = await repo.contacts.create({ displayName: "Boundary contact" });
    for (const occurredAt of [period.from, "2026-10-31T23:59:59.999Z", period.until]) {
      await repo.contactInteractions.createInteraction({
        participants: [contact.entityId],
        kind: "meeting",
        occurredAt: new Date(occurredAt),
        summary: "Meeting without a recorded end",
      });
    }
    await repo.contactInteractions.createInteraction({
      participants: [contact.entityId],
      kind: "note",
      occurredAt: new Date("2026-11-10T10:00:00Z"),
      endedAt: new Date("2026-11-10T11:00:00Z"),
      summary: "A note is not meeting time",
    });
    expect((await repo.contactInteractions.workspaceActivity(period)).summary).toEqual({
      total: 2,
      contacts: 1,
      meetingsAndCalls: 1,
      recordedMinutes: 0,
      published: 0,
    });
  });
  test("aggregates the organization's records only, excludes deleted records, and groups local days", async () => {
    const owner = f.forActor(f.alice);
    const member = f.forActor(f.bob);
    const visible = await member.contacts.create({ displayName: "Visible contact" });
    const ownerContact = await owner.contacts.create({ displayName: "Owner's contact" });
    const other = f.forActor(f.outsider, f.orgB);
    const foreign = await other.contacts.create({ displayName: "Other organization" });
    const create = (repo: typeof owner, contactEntityId: string, summary: string) =>
      repo.contactInteractions.createInteraction({
        participants: [contactEntityId],
        kind: "call",
        occurredAt: new Date("2026-11-10T01:00:00Z"),
        endedAt: new Date("2026-11-10T01:20:00Z"),
        summary,
      });
    await create(member, visible.entityId, "Visible");
    await create(owner, ownerContact.entityId, "Owner's");
    await create(other, foreign.entityId, "Foreign");
    const deleted = await create(member, visible.entityId, "Deleted interaction");
    await member.contactInteractions.softDelete(deleted.entityId);
    const deletedContact = await member.contacts.create({ displayName: "Deleted contact" });
    await create(member, deletedContact.entityId, "Deleted participant");
    await owner.entities.softDelete(deletedContact.entityId);
    await member.contactInteractions.createInteraction({
      participants: [visible.entityId],
      kind: "email",
      occurredAt: new Date(period.until),
      summary: "Outside the half-open period",
    });
    const activity = await member.contactInteractions.workspaceActivity(period);
    expect(activity.summary).toEqual({
      total: 3,
      contacts: 3,
      meetingsAndCalls: 3,
      recordedMinutes: 60,
      published: 0,
    });
    expect(activity.activity).toEqual([{ day: "2026-11-09", kind: "call", count: 3 }]);
    expect(
      (await member.contactInteractions.workspaceTimeline(period)).items
        .map((r) => r.summary)
        .sort(),
    ).toEqual(["Deleted participant", "Owner's", "Visible"]);
    expect((await owner.contactInteractions.workspaceActivity(period)).summary.total).toBe(3);
  });

  test("limits activity and the timeline to the caller's own records when logged by me", async () => {
    const owner = f.forActor(f.alice);
    const member = f.forActor(f.bob);
    const contact = await member.contacts.create({ displayName: "Shared contact" });
    for (const [repo, summary] of [
      [member, "Member's"],
      [owner, "Owner's"],
    ] as const)
      await repo.contactInteractions.createInteraction({
        participants: [contact.entityId],
        kind: "note",
        occurredAt: new Date("2026-11-10T12:00:00Z"),
        summary,
      });
    const mine = { ...period, loggedBy: "me" as const };
    expect((await owner.contactInteractions.workspaceActivity(period)).summary.total).toBe(2);
    expect((await owner.contactInteractions.workspaceActivity(mine)).summary.total).toBe(1);
    expect(
      (await owner.contactInteractions.workspaceTimeline(mine)).items.map((r) => r.summary),
    ).toEqual(["Owner's"]);
    expect(
      (await member.contactInteractions.workspaceTimeline(mine)).items.map((r) => r.summary),
    ).toEqual(["Member's"]);
  });

  test("filters the whole timeline and paginates equal times without duplicates", async () => {
    const repo = f.forActor(f.bob);
    const contact = await repo.contacts.create({ displayName: "Maya Chen" });
    await fourAtATime(52, (i) =>
      repo.contactInteractions.createInteraction({
        participants: [contact.entityId],
        kind: i === 0 ? "email" : "meeting",
        occurredAt: new Date("2026-11-10T12:00:00Z"),
        summary: i === 0 ? "Proposal 100% ready" : `Pilot review ${i}`,
      }),
    );
    const first = await repo.contactInteractions.workspaceTimeline(period);
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await repo.contactInteractions.workspaceTimeline({
      ...period,
      ...first.nextCursor!,
    });
    expect(second.items).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.items, ...second.items].map((r) => r.entityId)).size).toBe(52);
    const filtered = await repo.contactInteractions.workspaceTimeline({
      ...period,
      kind: "email",
      search: "100%",
      origin: "manual",
    });
    expect(filtered.items.map((r) => r.summary)).toEqual(["Proposal 100% ready"]);
    expect(
      (await repo.contactInteractions.workspaceTimeline({ ...period, search: "Maya" })).items,
    ).toHaveLength(50);
    expect(
      (await repo.contactInteractions.workspaceTimeline({ ...period, search: "100_" })).items,
    ).toHaveLength(0);
  });
});

test("the workspace summary reads the filtered interactions in one statement", async () => {
  const repo = f.forActor(f.alice);
  const [first, second] = [
    await repo.contacts.create({ displayName: "First" }),
    await repo.contacts.create({ displayName: "Second" }),
  ];
  for (const [kind, occurredAt, minutes, participants] of [
    ["call", "2026-11-10T15:00:00Z", 30, [first.entityId, second.entityId]],
    ["meeting", "2026-11-10T16:00:00Z", 45, [first.entityId]],
    ["note", "2026-11-12T15:00:00Z", 0, [second.entityId]],
  ] as const)
    await repo.contactInteractions.createInteraction({
      participants: [...participants],
      kind,
      occurredAt: new Date(occurredAt),
      endedAt: minutes ? new Date(Date.parse(occurredAt) + minutes * 60_000) : undefined,
      summary: kind,
    });
  const measured = await measureDatabaseWork(() =>
    repo.contactInteractions.workspaceActivity(period),
  );
  expect(measured.result.summary).toEqual({
    total: 3,
    contacts: 2,
    meetingsAndCalls: 2,
    recordedMinutes: 75,
    published: 0,
  });
  // Kinds of one day come in no set order.
  const byDayAndKind = measured.result.activity.toSorted((left, right) =>
    `${left.day} ${left.kind}`.localeCompare(`${right.day} ${right.kind}`),
  );
  expect(byDayAndKind).toEqual([
    { day: "2026-11-10", kind: "call", count: 1 },
    { day: "2026-11-10", kind: "meeting", count: 1 },
    { day: "2026-11-12", kind: "note", count: 1 },
  ]);
  expect(measured.statements).toBe(1);
});
