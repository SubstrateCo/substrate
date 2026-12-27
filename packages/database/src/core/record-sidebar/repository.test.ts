import { realtimeKeys } from "@substrate/contracts/realtime";
import {
  compareSidebarOrder,
  type RecordSidebar,
  type RecordSidebarAction,
  type RecordSidebarType,
} from "@substrate/contracts/record-sidebar";
import { sidebarRecordTypes } from "@substrate/contracts/records";

import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { commit } from "../effects";
import { entities } from "../entities/schema";
import { RepositoryContext } from "../repository-context";
import { recordSidebarRepository } from "./repository";
import { recordSidebarItems } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { actorEntityId, organizationId });
const read = (type: RecordSidebarType, actor = f.alice, org = f.orgA) =>
  recordSidebarRepository(context(actor, org)).get(type);
const write = (
  type: RecordSidebarType,
  action: RecordSidebarAction,
  actor = f.alice,
  org = f.orgA,
) =>
  commit(f.db, (tx) =>
    recordSidebarRepository(
      new RepositoryContext(tx, { actorEntityId: actor, organizationId: org }),
    ).mutate(type, action),
  );
const ordered = (sidebar: RecordSidebar, sectionId: string | null = null) =>
  sidebar.items
    .filter((row) => row.sectionId === sectionId)
    .sort(compareSidebarOrder)
    .map((row) => row.id);

test("interfaces register personal sidebar grouping", () => {
  expect(sidebarRecordTypes).toContain("interface");
});

for (const type of sidebarRecordTypes) {
  test(`${type}: personal groups support rename, reorder, placement and deletion without changing records`, async () => {
    const a = await recordFixtures[type](context());
    const b = await recordFixtures[type](context());
    await f.db.update(entities).set({ title: "A" }).where(eq(entities.entityId, a.entityId));
    await f.db.update(entities).set({ title: "B" }).where(eq(entities.entityId, b.entityId));
    const records = await f.db.select().from(entities);
    expect(ordered(await read(type))).toEqual([a.entityId, b.entityId]);
    const created = await write(type, { action: "create", name: "Work", entityId: b.entityId });
    const first = created.result.sections[0]!.id;
    expect(ordered(created.result, first)).toEqual([b.entityId]);
    expect(created.hints).toContainEqual({
      audience: realtimeKeys.actor(f.orgA, f.alice),
      domain: "record-sidebar",
    });
    const second = (await write(type, { action: "create", name: "Other" })).result.sections[1]!.id;
    await write(type, { action: "rename", sectionId: first, name: "Renamed" });
    const reordered = await write(type, { action: "reorder", sectionIds: [second, first] });
    expect(reordered.result.sections.map((row) => row.name)).toEqual(["Other", "Renamed"]);
    await write(type, {
      action: "place",
      entityId: a.entityId,
      sectionId: first,
      afterEntityId: b.entityId,
    });
    expect(ordered(await read(type), first)).toEqual([b.entityId, a.entityId]);
    await write(type, { action: "delete", sectionId: first });
    expect(ordered(await read(type))).toEqual([a.entityId, b.entityId]);
    expect(await f.db.select().from(recordSidebarItems)).toEqual([]);
    expect(await f.db.select().from(entities)).toEqual(records);
    expect((await read(type, f.bob)).sections).toEqual([]);
  });
}

test("moving after an unkeyed record preserves the visible default order and only keys its prefix", async () => {
  const records = await Promise.all(
    ["A", "B", "C", "D"].map(async (title) => {
      const row = await recordFixtures.project(context());
      await f.db.update(entities).set({ title }).where(eq(entities.entityId, row.entityId));
      return row.entityId;
    }),
  );
  const a = records[0]!;
  const b = records[1]!;
  const c = records[2]!;
  const d = records[3]!;
  const moved = await write("project", {
    action: "place",
    entityId: d,
    sectionId: null,
    afterEntityId: b,
  });
  expect(ordered(moved.result)).toEqual([a, b, d, c]);
  expect(moved.result.items.find((row) => row.id === c)?.sidebarSortKey).toBeNull();
  const keys = await f.db.select().from(recordSidebarItems);
  await write("project", { action: "place", entityId: d, sectionId: null, afterEntityId: a });
  const after = await f.db.select().from(recordSidebarItems);
  expect(after.filter((row) => row.recordEntityId !== d)).toEqual(
    keys.filter((row) => row.recordEntityId !== d),
  );
});

for (const type of sidebarRecordTypes) {
  test(`${type}: sections and placements reject another owner, organization, type, hidden or archived records`, async () => {
    const project = await recordFixtures[type](context());
    const outside = await recordFixtures[type](context(f.outsider, f.orgB));
    const wrongType = await recordFixtures.contact(context());
    const section = (await write(type, { action: "create", name: "Mine" })).result.sections[0]!.id;
    for (const action of [
      { action: "rename", sectionId: section, name: "Stolen" },
      { action: "delete", sectionId: section },
      { action: "place", entityId: project.entityId, sectionId: section, afterEntityId: null },
    ] satisfies RecordSidebarAction[])
      expect(await rejection(write(type, action, f.bob))).toBeInstanceOf(AccessDeniedError);
    for (const id of [wrongType.entityId, outside.entityId])
      expect(
        await rejection(
          write(type, {
            action: "place",
            entityId: id,
            sectionId: null,
            afterEntityId: null,
          }),
        ),
      ).toBeInstanceOf(AccessDeniedError);
    expect((await read(type, f.bob)).items).toEqual([]);
    await f.db
      .update(entities)
      .set({ archivedAt: new Date() })
      .where(eq(entities.entityId, project.entityId));
    expect((await read(type)).items).toEqual([]);
    expect(
      await rejection(
        write(type, {
          action: "create",
          name: "Rollback",
          entityId: project.entityId,
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect((await read(type)).sections.map((row) => row.name)).toEqual(["Mine"]);
  });
}

test("duplicate names and malformed section orders fail atomically", async () => {
  await write("project", { action: "create", name: "Work" });
  const { sections } = (await write("project", { action: "create", name: "Other" })).result;
  const section = sections[0]!.id;
  expect(await rejection(write("project", { action: "create", name: "work" }))).toBeInstanceOf(
    ConflictError,
  );
  for (const action of [
    { action: "create", name: "  " },
    { action: "reorder", sectionIds: [] },
    { action: "reorder", sectionIds: [section, section] },
  ] satisfies RecordSidebarAction[])
    expect(await rejection(write("project", action))).toBeInstanceOf(ValidationError);
  expect((await read("project")).sections).toEqual(sections);
});

test("concurrent changes preserve distinct sections or report a conflict", async () => {
  await write("project", { action: "create", name: "First" });
  const names = ["Second", "Third"];
  const results = await Promise.allSettled(
    names.map((name) => write("project", { action: "create", name })),
  );
  const saved = names.filter((_, index) => results[index]!.status === "fulfilled");
  expect(saved.length).toBeGreaterThan(0);
  for (const result of results)
    if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
  expect((await read("project")).sections.map((section) => section.name).sort()).toEqual([
    "First",
    ...saved,
  ]);
});

test("session repositories expose the sidebar inside and outside committed transactions", async () => {
  const repos = await f.forSession("alice");
  const created = await repos.transaction((tx) =>
    tx.recordSidebar.mutate("project", {
      action: "create",
      name: "Session",
    }),
  );
  expect(created.result.sections.map((row) => row.name)).toEqual(["Session"]);
  expect(await repos.recordSidebar.get("project")).toEqual(created.result);
});

for (const type of sidebarRecordTypes) {
  test(`${type}: viewers file shared records without changing the owner's sidebar; revoked records disappear`, async () => {
    const project = await recordFixtures[type](context());
    await f.forActor(f.alice).transaction((repos) =>
      repos.permissions.grant({
        entityId: project.entityId,
        actorEntityId: f.bob,
        level: "view",
      }),
    );
    const personal = await write(
      type,
      {
        action: "create",
        name: "Reading",
        entityId: project.entityId,
      },
      f.bob,
    );
    expect(personal.result.items[0]?.sectionId).toBe(personal.result.sections[0]!.id);
    expect((await read(type)).items).toEqual([
      {
        id: project.entityId,
        sectionId: null,
        sidebarSortKey: null,
      },
    ]);
    await f.forActor(f.alice).transaction((repos) =>
      repos.permissions.revoke({
        entityId: project.entityId,
        actorEntityId: f.bob,
      }),
    );
    expect((await read(type, f.bob)).items).toEqual([]);
    expect(
      await rejection(
        write(
          type,
          {
            action: "place",
            entityId: project.entityId,
            sectionId: null,
            afterEntityId: null,
          },
          f.bob,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  });
}

for (const type of sidebarRecordTypes) {
  test(`${type}: database references prevent cross-owner sections, cross-organization records and wrong types`, async () => {
    const project = await recordFixtures[type](context());
    const foreign = await recordFixtures[type](context(f.outsider, f.orgB));
    const wrongType = await recordFixtures.contact(context());
    await write(type, { action: "create", name: "Alice" });
    const sectionId = (await write(type, { action: "create", name: "Bob" }, f.bob)).result
      .sections[0]!.id;
    for (const [id, section] of [
      [project.entityId, sectionId],
      [foreign.entityId, null],
      [wrongType.entityId, null],
    ] as const) {
      const failure = await rejection(
        f.db.insert(recordSidebarItems).values({
          organizationId: f.orgA,
          actorEntityId: f.alice,
          entityType: type,
          recordEntityId: id,
          sectionId: section,
        }),
      );
      expect(failure).toHaveProperty("cause.code", "23503");
    }
    expect(await f.db.select().from(recordSidebarItems)).toEqual([]);
  });
}
