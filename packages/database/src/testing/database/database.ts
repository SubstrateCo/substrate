import { rootEntityValues } from "../../core/entities/identity";
import { RepositoryContext } from "../../core/repository-context";
import { createContextService } from "../../features/context/service";
import { migrateDatabase } from "../../migrations";
import { ActorRepositories, createRepositories } from "../../repositories";
import * as schema from "../../schema";
import { createAcceptedMessagingService } from "../messaging";
import { resetTestData, testDatabase } from "./connection";
import { beforeAll, beforeEach } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const dialect = new PgDialect();

/**
 * Resets the database and inserts the fixture before each test. With `once`, it does so once before
 * all tests in the scope, which then share their rows: use it only for tests that read, or put the
 * tests that write last.
 */
export function setupDatabase(options: { once?: boolean } = {}) {
  const { fixture, reset } = databaseFixture();
  (options.once ? beforeAll : beforeEach)(reset);
  return fixture;
}

let migrated: Promise<void> | undefined;

async function migrateStandaloneDatabase() {
  await testDatabase.execute(sql`SET client_min_messages TO WARNING`);
  await migrateDatabase(testDatabase);
}

/** Standalone model trials share a migrated pool, but never share fixture rows. */
export async function freshDatabase() {
  migrated ??= migrateStandaloneDatabase();
  await migrated;
  const { fixture, reset } = databaseFixture();
  await reset();
  return fixture;
}

function databaseFixture() {
  const fixture = {
    db: testDatabase,
    orgA: "org-a",
    orgB: "org-b",
    alice: "",
    bob: "",
    outsider: "",
  };

  async function reset() {
    fixture.alice = crypto.randomUUID();
    fixture.bob = crypto.randomUUID();
    fixture.outsider = crypto.randomUUID();
    const actors = [
      { entityId: fixture.alice, organizationId: fixture.orgA, userId: "alice" },
      { entityId: fixture.bob, organizationId: fixture.orgA, userId: "bob" },
      { entityId: fixture.outsider, organizationId: fixture.orgB, userId: "outsider" },
    ];
    // Finish provisioning before actor triggers run. Both statements share the reset transaction.
    const organizations = testDatabase
      .insert(schema.organization)
      .values([
        { id: fixture.orgA, name: "A", slug: "a" },
        { id: fixture.orgB, name: "B", slug: "b" },
      ])
      .onConflictDoUpdate({
        target: schema.organization.id,
        set: {
          name: sql`excluded.name`,
          slug: sql`excluded.slug`,
          logo: null,
          metadata: null,
          taskDependencyVersion: 0,
          createdAt: sql`excluded.created_at`,
        },
      });
    const inserts = [
      testDatabase.insert(schema.organizationApps).values(
        [fixture.orgA, fixture.orgB].map((organizationId) => ({
          organizationId,
          appId: "tasks" as const,
          enabled: true,
        })),
      ),
      testDatabase.insert(schema.user).values([
        { id: "alice", name: "Alice", email: "alice@example.com", emailVerified: true },
        { id: "bob", name: "Bob", email: "bob@example.com", emailVerified: true },
        { id: "outsider", name: "Outsider", email: "outside@example.com", emailVerified: true },
      ]),
      testDatabase.insert(schema.member).values([
        { id: "alice-a", userId: "alice", organizationId: fixture.orgA, role: "owner" },
        { id: "bob-a", userId: "bob", organizationId: fixture.orgA, role: "member" },
        { id: "outsider-b", userId: "outsider", organizationId: fixture.orgB, role: "owner" },
      ]),
      testDatabase
        .insert(schema.entities)
        .values(
          actors.map((actor) => rootEntityValues(actor.organizationId, "actor", actor.entityId)),
        ),
      testDatabase
        .insert(schema.actors)
        .values(actors.map((actor) => ({ ...actor, type: "human" as const }))),
    ];
    const grants = testDatabase.insert(schema.entityGrants).values(
      actors.map((actor) => ({
        entityId: actor.entityId,
        organizationId: actor.organizationId,
        actorEntityId: actor.entityId,
        level: "owner" as const,
      })),
    );
    // The values are inlined, so the reset and the fixture share one round trip and one commit.
    await resetTestData(
      dialect.sqlToQuery(
        sql`${organizations.getSQL()}; WITH ${sql.join(
          inserts.map(
            (insert, index) => sql`${sql.identifier(`fixture_${index}`)} AS (${insert.getSQL()})`,
          ),
          sql`, `,
        )} ${grants.getSQL()}`.inlineParams(),
      ).sql,
    );
  }

  const actorsFixture = Object.assign(fixture, {
    forActor: (actorEntityId: string, organizationId = fixture.orgA) =>
      new ActorRepositories(testDatabase, { organizationId, actorEntityId }),
    forSession: (userId: string, organizationId = fixture.orgA) =>
      createRepositories(testDatabase).forSession({ userId, organizationId }),
    messaging: (userId: string, organizationId = fixture.orgA, actorEntityId?: string) =>
      createAcceptedMessagingService(testDatabase, { userId, organizationId, actorEntityId }),
    context: (userId = "alice", organizationId = fixture.orgA) =>
      createContextService(testDatabase, { userId, organizationId }),
    verifyEmails: () => testDatabase.update(schema.user).set({ emailVerified: true }),
    unverifyEmail: (userId: string) =>
      testDatabase
        .update(schema.user)
        .set({ emailVerified: false })
        .where(eq(schema.user.id, userId)),
    accessLevel: async (actorEntityId: string, entityId: string) =>
      (
        await new RepositoryContext(testDatabase, {
          organizationId: fixture.orgA,
          actorEntityId,
        }).requireAccess(entityId, "view")
      ).level,
  });
  return { reset, fixture: actorsFixture };
}
