import { RepositoryContext, type PermissionLevel } from "../../core/repository-context";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { notifications } from "./schema";
import { expect, test } from "bun:test";

const f = setupDatabase();

test.each(["deal", "table", "interface", "file", "file_folder"] as const)(
  "%s access changes reach the affected person's Inbox through the domain write path",
  async (type) => {
    await f.verifyEmails();
    const record = await recordFixtures[type](
      new RepositoryContext(f.db, {
        organizationId: f.orgA,
        actorEntityId: f.alice,
        userId: "alice",
      }),
    );
    const alice = await f.forSession("alice");
    const bob = await f.forSession("bob");
    const change = (level: PermissionLevel | null) => {
      if (type === "deal")
        return level
          ? alice.crm.share(record.entityId, f.bob, level)
          : alice.crm.revoke(record.entityId, f.bob);
      if (type === "table")
        return alice.tables.share({
          requestId: crypto.randomUUID(),
          tableId: record.entityId,
          actorEntityId: f.bob,
          level,
        });
      if (type === "interface")
        return alice.interfaces.share({
          requestId: crypto.randomUUID(),
          interfaceId: record.entityId,
          actorEntityId: f.bob,
          level,
        });
      return level
        ? alice.permissions.grant({ entityId: record.entityId, actorEntityId: f.bob, level })
        : alice.permissions.revoke({ entityId: record.entityId, actorEntityId: f.bob });
    };
    await change("edit");
    await change("edit");
    await change("view");
    const visible = await bob.feed.list();
    expect(visible.map((item) => item.kind)).toEqual(["access_changed", "access_granted"]);
    expect(visible[0]).toMatchObject({
      title: record.title,
      entityType: type,
      accessLevel: "view",
    });
    await change(null);
    const removed = await bob.feed.list();
    expect(removed.map((item) => item.kind)).toEqual([
      "access_removed",
      "access_changed",
      "access_granted",
    ]);
    expect(
      removed.map(({ entityId, entityType, accessLevel }) => ({
        entityId,
        entityType,
        accessLevel,
      })),
    ).toEqual(
      Array.from({ length: 3 }, () => ({ entityId: null, entityType: null, accessLevel: null })),
    );
    expect((await bob.focus.list()).updates).toEqual([]);
  },
);

test("sharing, level changes and removal stay in Updates, without leaking revoked resources", async () => {
  await f.verifyEmails();
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  const { result: project } = await alice.projects.create({ name: "Private launch" });
  await alice.tasks.create({ projectEntityId: project.entityId, title: "Inherited task" });
  await alice.projects.share(project.entityId, f.bob, "edit");
  let groups = await bob.feed.groups({ filter: "unread", limit: 20 });
  expect(groups.items).toHaveLength(1);
  expect(groups.items[0]).toMatchObject({
    kind: "access_granted",
    title: "Private launch",
    accessLevel: "edit",
    actorName: "Alice",
    count: 1,
    alert: false,
  });
  expect((await bob.focus.list()).updates).toEqual([]);
  expect(await alice.feed.list()).toEqual([]);
  await alice.projects.share(project.entityId, f.bob, "edit");
  expect(await bob.feed.list()).toHaveLength(1);
  await alice.projects.share(project.entityId, f.bob, "view");
  expect((await bob.feed.list())[0]).toMatchObject({
    kind: "access_changed",
    accessLevel: "view",
  });
  await alice.projects.revoke(project.entityId, f.bob);
  const items = await bob.feed.list();
  expect(items).toHaveLength(3);
  for (const item of items)
    expect(item).toMatchObject({
      title: "a resource you can’t open",
      entityId: null,
      entityType: null,
      location: null,
      excerpt: null,
      accessLevel: null,
      alert: false,
    });
  expect(items[0]!.kind).toBe("access_removed");
  groups = await bob.feed.groups({ filter: "unread", limit: 20 });
  expect(groups.items[0]).toMatchObject({ count: 3, unreadCount: 3 });
  const group = groups.items[0]!;
  await bob.feed.markGroupRead({ groupKey: group.groupKey, through: group.newestCursor });
  expect(await bob.feed.hasUnread()).toBe(false);
  expect((await bob.feed.groupEvents({ groupKey: group.groupKey, limit: 20 })).items).toHaveLength(
    3,
  );
  const outsider = await f.forSession("outsider", f.orgB);
  expect(await outsider.feed.list()).toEqual([]);
  expect((await f.db.select().from(notifications)).every((row) => row.pushDueAt === null)).toBe(
    true,
  );
});

test("generic grants notify once and failed or self changes do not notify", async () => {
  await f.verifyEmails();
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  const { result: project } = await alice.projects.create({ name: "Plan" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(await bob.feed.list()).toHaveLength(1);
  expect(
    await rejection(
      alice.permissions.grant({
        entityId: project.entityId,
        actorEntityId: f.outsider,
        level: "view",
      }),
    ),
  ).toBeInstanceOf(Error);
  expect(
    await rejection(
      alice.transaction(async (repo) => {
        await repo.permissions.grant({
          entityId: project.entityId,
          actorEntityId: f.bob,
          level: "edit",
        });
        throw new Error("Rollback");
      }),
    ),
  ).toMatchObject({ message: "Rollback" });
  expect(await bob.feed.list()).toHaveLength(1);
  await alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  await alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await bob.feed.list()).toHaveLength(2);
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "owner",
  });
  await bob.permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level: "edit" });
  expect(await bob.feed.list()).toHaveLength(3);
});
