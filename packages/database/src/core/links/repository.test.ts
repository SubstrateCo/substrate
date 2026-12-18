import { AccessDeniedError, ConflictError, ValidationError } from "../../index";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { entityLinks } from "./schema";
import { describe, expect, test } from "bun:test";

const f = setupDatabase();

describe("links", () => {
  test("links do not grant access or reveal inaccessible targets", async () => {
    const repo = f.forActor(f.alice);
    const shared = await repo.projects.create({ name: "Shared" });
    const privateAccount = await repo.projects.create({ name: "Private" });
    await repo.links.create({ entityId: shared.entityId, otherEntityId: privateAccount.entityId });
    await repo.permissions.grant({
      entityId: shared.entityId,
      actorEntityId: f.bob,
      level: "edit",
    });
    expect(await f.forActor(f.bob).links.list(shared.entityId)).toEqual([]);
    expect(
      await rejection(
        f.forActor(f.bob).links.remove({
          entityId: shared.entityId,
          otherEntityId: privateAccount.entityId,
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    await repo.permissions.grant({
      entityId: privateAccount.entityId,
      actorEntityId: f.bob,
      level: "view",
    });
    const bob = f.forActor(f.bob);
    expect(await bob.links.list(shared.entityId)).toHaveLength(1);
    expect(await bob.links.list(privateAccount.entityId)).toHaveLength(1);
    await repo.permissions.revoke({ entityId: shared.entityId, actorEntityId: f.bob });
    expect(await f.forActor(f.bob).links.list(privateAccount.entityId)).toEqual([]);
  });

  test("related_to has no direction and rejects duplicate, self, and cross-organization links", async () => {
    const repo = f.forActor(f.alice);
    const a = await repo.contacts.create({ displayName: "A" });
    const b = await repo.contacts.create({ displayName: "B" });
    const other = await f.forActor(f.outsider, f.orgB).contacts.create({ displayName: "Other" });
    await repo.links.create({ entityId: b.entityId, otherEntityId: a.entityId });
    const [stored] = await repo.links.list(a.entityId);
    expect([stored!.sourceEntityId, stored!.targetEntityId]).toEqual(
      [a.entityId, b.entityId].sort(),
    );
    expect(await repo.links.list(b.entityId)).toEqual([stored!]);
    expect(
      await rejection(repo.links.create({ entityId: a.entityId, otherEntityId: b.entityId })),
    ).toBeInstanceOf(ConflictError);
    expect(
      await rejection(repo.links.create({ entityId: a.entityId, otherEntityId: a.entityId })),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(repo.links.create({ entityId: a.entityId, otherEntityId: other.entityId })),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await repo.links.list(a.entityId)).toHaveLength(1);
  });

  test("a link write reads both records once and joins the request's transaction", async () => {
    await f.verifyEmails();
    const repo = f.forActor(f.alice);
    const a = await repo.contacts.create({ displayName: "A" });
    const b = await repo.contacts.create({ displayName: "B" });
    const session = await f.forSession("alice");
    const link = { entityId: a.entityId, otherEntityId: b.entityId };
    // BEGIN, workspace, both records' access, the write, the outbox row, COMMIT.
    const created = await measureDatabaseWork(() => session.links.create(link));
    expect(created.statements).toBeLessThanOrEqual(6);
    expect(created.result.hints).toHaveLength(2);
    const duplicate = await measureDatabaseWork(() => rejection(session.links.create(link)));
    expect(duplicate.result).toBeInstanceOf(ConflictError);
    expect(duplicate.statements).toBeLessThanOrEqual(5);
    const removed = await measureDatabaseWork(() => session.links.remove(link));
    expect(removed.statements).toBeLessThanOrEqual(6);
    expect(await repo.links.list(a.entityId)).toEqual([]);
  });

  test("the database stores related_to only in ID order", async () => {
    const repo = f.forActor(f.alice);
    const a = await repo.contacts.create({ displayName: "A" });
    const b = await repo.contacts.create({ displayName: "B" });
    const [low, high] = [a.entityId, b.entityId].sort();
    expect(
      await rejection(
        f.db.insert(entityLinks).values({
          organizationId: f.orgA,
          sourceEntityId: high!,
          targetEntityId: low!,
          relationType: "related_to",
          createdByActorEntityId: f.alice,
        }),
      ),
    ).toBeInstanceOf(Error);
  });

  test("only an editor of the entity can remove a link", async () => {
    const repo = f.forActor(f.alice);
    const a = await repo.projects.create({ name: "A" });
    const b = await repo.projects.create({ name: "B" });
    const link = { entityId: a.entityId, otherEntityId: b.entityId };
    await repo.links.create(link);
    for (const entityId of [a.entityId, b.entityId]) {
      await repo.permissions.grant({ entityId, actorEntityId: f.bob, level: "view" });
    }
    expect(await rejection(f.forActor(f.bob).links.remove(link))).toBeInstanceOf(AccessDeniedError);
    await repo.links.remove({ entityId: b.entityId, otherEntityId: a.entityId });
    expect(await repo.links.list(a.entityId)).toEqual([]);
  });
});
