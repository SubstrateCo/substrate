import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError, ValidationError, type PermissionLevel } from "../../index";
import { ActorRepositories } from "../../repositories";
import { actors, entityGrants, member } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { createActor } from "../actors/provisioning/provisioning";
import { RepositoryContext } from "../repository-context";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { describe, expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

describe("access controls", () => {
  test("organization admin cannot automatically read private entities", async () => {
    const project = await f.forActor(f.alice).projects.create({ name: "Private" });
    expect(await rejection(f.forActor(f.bob).projects.get(project.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await f.forActor(f.bob).projects.list()).toEqual([]);
  });

  propTest(
    "permission change sequences preserve grants on rejection and enforce access ordering",
    { seed: 42017, maxRuns: 8 },
    property(
      gen.array(
        gen.record({
          operation: gen.constantFrom("grant", "revoke", "share"),
          authorized: gen.bool(),
          level: gen.constantFrom("view", "comment", "edit"),
        }),
        { minLength: 1, maxLength: 12 },
      ),
      async (steps) => {
        const project = await f.forActor(f.alice).projects.create({ name: "Private" });
        const context = new RepositoryContext(f.db, {
          organizationId: f.orgA,
          actorEntityId: f.bob,
        });
        const ranks = { view: 1, comment: 2, edit: 3, owner: 4 };
        let current: PermissionLevel | null = null;
        for (const { operation, authorized, level } of steps) {
          const repo = f.forActor(authorized ? f.alice : f.bob);
          const input = { entityId: project.entityId, actorEntityId: f.bob, level };
          const change = {
            grant: () => repo.permissions.grant(input),
            revoke: () => repo.permissions.revoke(input),
            share: () => repo.projects.share(project.entityId, f.bob, level),
          }[operation]();
          if (authorized) {
            await change;
            current = operation === "revoke" ? null : level;
          } else expect(await rejection(change)).toBeInstanceOf(AccessDeniedError);
          const grants = await f.db
            .select()
            .from(entityGrants)
            .where(eq(entityGrants.entityId, project.entityId));
          const levels = new Map(grants.map((g) => [g.actorEntityId, g.level]));
          expect(grants).toHaveLength(current ? 2 : 1);
          expect(levels.get(f.alice)).toBe("owner");
          expect(levels.get(f.bob) ?? null).toBe(current);
          for (const minimum of ["view", "comment", "edit", "owner"] as const)
            expect(await context.actorCanAccess(f.bob, project.entityId, minimum)).toBe(
              current !== null && ranks[current] >= ranks[minimum],
            );
        }
      },
    ),
  );

  test("enforces the view, comment, edit, owner hierarchy", async () => {
    const owner = f.forActor(f.alice);
    const other = f.forActor(f.bob);
    const project = await owner.projects.create({ name: "Original" });
    for (const level of ["view", "comment", "edit"] as const) {
      await owner.permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level });
      expect((await other.projects.get(project.entityId)).name).toBe("Original");
      expect(await f.accessLevel(f.bob, project.entityId)).toBe(level);
      expect(
        await rejection(
          other.permissions.grant({
            entityId: project.entityId,
            actorEntityId: f.bob,
            level: "owner",
          }),
        ),
      ).toBeInstanceOf(AccessDeniedError);
      if (level !== "edit") {
        expect(
          await rejection(
            other.projects.update(project.entityId, { name: "Changed", description: "" }),
          ),
        ).toBeInstanceOf(AccessDeniedError);
      }
    }
    expect(
      (await other.projects.update(project.entityId, { name: "Changed", description: "" })).name,
    ).toBe("Changed");
    await owner.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
    expect(await rejection(other.projects.get(project.entityId))).toBeInstanceOf(AccessDeniedError);
  });

  test("cannot revoke or downgrade the last owner", async () => {
    const repo = f.forActor(f.alice);
    const project = await repo.projects.create({ name: "Owned" });
    expect(
      await rejection(
        repo.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice }),
      ),
    ).toMatchObject({ message: expect.stringContaining("last owner") });
    expect(
      await rejection(
        repo.permissions.grant({
          entityId: project.entityId,
          actorEntityId: f.alice,
          level: "view",
        }),
      ),
    ).toMatchObject({ message: expect.stringContaining("last owner") });
    await repo.permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.bob,
      level: "owner",
    });
    const { db, queries } = recordQueries();
    queries.length = 0;
    await new ActorRepositories(db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    }).permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice });
    expect(queries.length).toBeLessThanOrEqual(6);
    expect(await f.accessLevel(f.bob, project.entityId)).toBe("owner");
  });

  test("a grant change hints the person and the record's readers, not the whole workspace", async () => {
    const repos = new ActorRepositories(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
    const project = await repos.projects.create({ name: "Shared" });
    const change = (entityId: string, level?: PermissionLevel) =>
      repos.transaction((tx) =>
        level
          ? tx.permissions.grant({ entityId, actorEntityId: f.bob, level })
          : tx.permissions.revoke({ entityId, actorEntityId: f.bob }),
      );
    const person = { audience: realtimeKeys.actor(f.orgA, f.bob), domain: "access" as const };
    for (const level of ["view", undefined] as const) {
      const projectHints = (await change(project.entityId, level)).hints;
      expect(
        projectHints.every(
          (hint) =>
            hint.audience[0] === "actor" ||
            hint.audience[0] === "entity" ||
            (hint.audience[0] === "user" && hint.audience[1] === "bob"),
        ),
      ).toBe(true);
      expect(projectHints).toEqual(
        expect.arrayContaining([
          person,
          {
            audience: realtimeKeys.entity(f.orgA, project.entityId),
            domain: "tasks",
            projectId: project.entityId,
          },
        ]),
      );
    }
  });

  test("unchanged grants and missing revocations write nothing, but still validate the target", async () => {
    const alice = f.forActor(f.alice);
    const project = await alice.projects.create({ name: "Shared" });
    const unshared = await alice.projects.create({ name: "Unshared" });
    await alice.permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.bob,
      level: "view",
    });
    // xmin changes with every row version, including an upsert that writes the same level.
    const grantRow = () =>
      f.db
        .select({ version: sql<string>`xmin::text`, level: entityGrants.level })
        .from(entityGrants)
        .where(
          and(eq(entityGrants.entityId, project.entityId), eq(entityGrants.actorEntityId, f.bob)),
        );
    const [before] = await grantRow();
    const { db, queries } = recordQueries();
    const repos = new ActorRepositories(db, { organizationId: f.orgA, actorEntityId: f.alice });
    const granted = await repos.transaction((tx) =>
      tx.permissions.grant({ entityId: project.entityId, actorEntityId: f.bob, level: "view" }),
    );
    expect(granted.hints).toEqual([]);
    expect(await grantRow()).toEqual([before!]);
    queries.length = 0;
    const revoked = await repos.transaction((tx) =>
      tx.permissions.revoke({ entityId: unshared.entityId, actorEntityId: f.bob }),
    );
    expect(revoked.hints).toEqual([]);
    expect(queries.filter((query) => /^(insert|update|delete)\b/i.test(query))).toEqual([
      expect.stringContaining('update "entities" set "access_version"'),
    ]);
    await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
    expect(
      await rejection(
        alice.permissions.grant({
          entityId: project.entityId,
          actorEntityId: f.bob,
          level: "view",
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await grantRow()).toEqual([before!]);
  });

  test("grants and revocations on a child reject; the container keeps its last owner", async () => {
    const alice = f.forActor(f.alice);
    const project = await alice.projects.create({ name: "Container" });
    const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Child" });
    expect(
      await rejection(
        alice.permissions.grant({ entityId: task.entityId, actorEntityId: f.bob, level: "owner" }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        alice.permissions.revoke({ entityId: task.entityId, actorEntityId: f.alice }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(
      await f.db.select().from(entityGrants).where(eq(entityGrants.entityId, task.entityId)),
    ).toEqual([]);
    expect(
      await rejection(
        alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice }),
      ),
    ).toMatchObject({ message: expect.stringContaining("last owner") });
    expect(await f.accessLevel(f.alice, task.entityId)).toBe("owner");
  });

  test("concurrent owners cannot revoke each other and leave an unowned entity", async () => {
    const alice = f.forActor(f.alice);
    const bob = f.forActor(f.bob);
    const project = await alice.projects.create({ name: "Owned" });
    await alice.permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.bob,
      level: "owner",
    });
    const results = await Promise.allSettled([
      alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob }),
      bob.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const grants = await f.db
      .select()
      .from(entityGrants)
      .where(eq(entityGrants.entityId, project.entityId));
    expect(grants).toHaveLength(1);
    expect(grants[0]!.level).toBe("owner");
  });

  test("rejects forged scope and cross-organization grants", async () => {
    const project = await f.forActor(f.alice).projects.create({ name: "Private" });
    const otherOrganization = f.forActor(f.outsider, f.orgB);
    expect(await rejection(otherOrganization.projects.get(project.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(
      await rejection(
        otherOrganization.projects.update(project.entityId, { name: "Changed", description: "" }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(await otherOrganization.projects.list()).toEqual([]);
    expect(await rejection(f.forActor(f.outsider).projects.get(project.entityId))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(
      await rejection(f.forActor(f.alice, f.orgB).projects.create({ name: "Wrong org" })),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(
        f.forActor(f.alice).permissions.grant({
          entityId: project.entityId,
          actorEntityId: f.outsider,
          level: "view",
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  });

  test("membership removal invalidates existing repository scopes", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Private" });
    await f.db.delete(member).where(eq(member.id, "alice-a"));
    expect(await rejection(repo.contacts.get(contact.entityId))).toBeInstanceOf(AccessDeniedError);
    expect(await rejection(repo.contacts.create({ displayName: "Blocked" }))).toBeInstanceOf(
      AccessDeniedError,
    );
  });

  test("agents without a user owner cannot receive grants or access records", async () => {
    const agent = await createActor(f.db, {
      organizationId: f.orgA,
      type: "agent",
    });
    const project = await f.forActor(f.alice).projects.create({ name: "Customer" });
    expect(
      await rejection(f.forActor(agent.entityId).projects.get(project.entityId)),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(
        f.forActor(f.alice).permissions.grant({
          entityId: project.entityId,
          actorEntityId: agent.entityId,
          level: "edit",
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(f.forActor(agent.entityId).projects.create({ name: "Blocked" })),
    ).toBeInstanceOf(AccessDeniedError);
    await f.db
      .update(actors)
      .set({ disabledAt: new Date() })
      .where(eq(actors.entityId, agent.entityId));
    expect(
      await rejection(f.forActor(agent.entityId).projects.get(project.entityId)),
    ).toBeInstanceOf(AccessDeniedError);
  });

  test("soft-deleted entities disappear from reads and lists", async () => {
    const repo = f.forActor(f.alice);
    const contact = await repo.contacts.create({ displayName: "Deleted" });
    await repo.entities.softDelete(contact.entityId);
    expect(await repo.contacts.list()).toEqual([]);
    expect(await rejection(repo.contacts.get(contact.entityId))).toBeInstanceOf(AccessDeniedError);
  });

  test("disabled owner does not count as remaining active owner and type-scoped grants reject wrong types", async () => {
    const repo = f.forActor(f.alice);
    const project = await repo.projects.create({ name: "ActiveOwners" });
    await repo.permissions.grant({
      entityId: project.entityId,
      actorEntityId: f.bob,
      level: "owner",
    });
    const aliceGrant = async () =>
      (await repo.projects.getDetail(project.entityId)).members.find(
        (member) => member.actorEntityId === f.alice,
      );
    expect(await aliceGrant()).toMatchObject({ isLastActiveOwner: false });
    await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
    expect(await aliceGrant()).toMatchObject({ isLastActiveOwner: true });
    expect(
      await rejection(
        repo.permissions.revoke({ entityId: project.entityId, actorEntityId: f.alice }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        repo.permissions.grant({
          entityId: project.entityId,
          actorEntityId: f.alice,
          level: "view",
        }),
      ),
    ).toBeInstanceOf(ValidationError);
    expect(
      await rejection(
        repo.permissions.grant({
          entityId: project.entityId,
          actorEntityId: f.bob,
          level: "view",
          type: ["file", "file_folder"],
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  });

  test("ActorRepositories.transaction persists hints to realtime_outbox", async () => {
    const repos = new ActorRepositories(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
    const project = await repos.projects.create({ name: "OutboxTest" });
    const committed = await repos.transaction((tx) =>
      tx.permissions.grant({
        entityId: project.entityId,
        actorEntityId: f.bob,
        level: "view",
      }),
    );
    expect(committed.hints.length).toBeGreaterThan(0);
    expect(committed.outbox).toBeDefined();
    const [row] = await f.db.execute<{ id: string }>(
      sql`SELECT id FROM realtime_outbox WHERE id = ${committed.outbox!.id}::uuid`,
    );
    expect(row?.id).toBe(committed.outbox!.id);
  });
});
