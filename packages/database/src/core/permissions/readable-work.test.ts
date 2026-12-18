import { createFolder } from "@substrate/contracts/files/library";
import { entityTypes, type EntityType } from "@substrate/contracts/records";

import { libraryRepository } from "../../features/files/library/library";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordFixtures } from "../../testing/records";
import { RepositoryContext } from "../repository-context";
import { entityReaders, readableCondition } from "./visibility";
import { expect, test } from "bun:test";
import { sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const f = setupDatabase();
const dialect = new PgDialect();

async function explain(fragment: SQL) {
  const query = dialect.sqlToQuery(sql`SELECT ${fragment} AS readable`);
  // SAFETY: Drizzle supplied these SQL parameters; postgres-js accepts the same bound values.
  const [result] = await f.db.$client.unsafe(query.sql, query.params as never[]);
  return {
    readable: result!.readable === true,
    // Rows of the entities table, where the actor's other records would show.
    rows: rowsVisited(
      await explainAnalyze(query.sql, query.params),
      (node) => node["Relation Name"] === "entities",
    ),
  };
}

test("a typed readable check finds exactly the readable records of that type", async () => {
  await f.verifyEmails();
  const ctx = new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  const made = new Map<string, EntityType>();
  for (const type of entityTypes)
    if (type !== "actor") made.set((await recordFixtures[type](ctx)).entityId, type);
  const library = libraryRepository(ctx);
  const folder = await library.createFolder(
    createFolder.parse({ requestId: crypto.randomUUID(), name: "Outer" }),
  );
  const inner = await library.createFolder(
    createFolder.parse({
      requestId: crypto.randomUUID(),
      name: "Inner",
      parentFolderId: folder.entityId,
    }),
  );
  made.set(folder.entityId, "file_folder").set(inner.entityId, "file_folder");
  const alice = f.forActor(f.alice);
  for (const [entityId, type] of made)
    if (["project", "deal", "file_folder", "table"].includes(type) && entityId !== inner.entityId)
      await alice.permissions.grant({ entityId, actorEntityId: f.bob, level: "view" });
  const agent = await ownedAgent(f, "bob");

  for (const actorEntityId of [f.alice, f.bob, agent.actorId]) {
    const scope = { organizationId: f.orgA, actorEntityId };
    for (const type of entityTypes) {
      const rows = await f.db.execute<{ id: string; type: string; any: boolean; typed: boolean }>(
        sql`SELECT e.entity_id AS id, e.entity_type AS type,
            ${readableCondition(scope, sql`e.entity_id`)} AS any,
            ${readableCondition(scope, sql`e.entity_id`, "view", type)} AS typed
          FROM entities e WHERE e.organization_id = ${f.orgA}`,
      );
      for (const row of rows) expect(row.typed).toBe(row.any && row.type === type);
    }
  }
  const bob = { organizationId: f.orgA, actorEntityId: f.bob };
  const seen = await f.db.execute<{ readable: boolean }>(
    sql`SELECT ${readableCondition(bob, sql`e.entity_id`)} AS readable
      FROM entities e WHERE e.organization_id = ${f.orgA} AND e.entity_type <> 'actor'`,
  );
  expect(new Set(seen.map((row) => row.readable))).toEqual(new Set([true, false]));
});

test("a typed readable check does not read the records of containers that cannot hold its type", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const contact = await alice.contacts.create({ displayName: "Buyer" });
  const [stage] = await alice.crm.ensurePipeline();
  const deal = await alice.crm.createDeal({
    title: "Sale",
    stageId: stage!.id,
    contactEntityIds: [contact.entityId],
  });
  const scope = { organizationId: f.orgA, actorEntityId: f.alice };
  const visited = { deal: new Array<number>(), contact: new Array<number>() };
  for (const tasks of [1000, 3000]) {
    await f.db.execute(sql`INSERT INTO entities (organization_id, entity_type, access_entity_id)
      SELECT ${f.orgA}, 'task', ${project.entityId}::uuid FROM generate_series(1, ${tasks})`);
    await f.db.execute(sql`ANALYZE entities`);
    const typedDeal = await explain(
      readableCondition(scope, sql`${deal.entityId}::uuid`, "view", "deal"),
    );
    const typedContact = await explain(
      readableCondition(scope, sql`${contact.entityId}::uuid`, "view", "contact"),
    );
    expect([typedDeal.readable, typedContact.readable]).toEqual([true, true]);
    visited.deal.push(typedDeal.rows);
    visited.contact.push(typedContact.rows);
  }
  // ANALYZE may let the planner do less work; unrelated tasks must not increase either check.
  expect(visited.deal[1]).toBeLessThanOrEqual(visited.deal[0]!);
  expect(visited.contact[1]).toBeLessThanOrEqual(visited.contact[0]!);
});

test("an untyped readable check of one record does not read the actor's other records", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const contact = await alice.contacts.create({ displayName: "Buyer" });
  const scope = { organizationId: f.orgA, actorEntityId: f.alice };
  const visited = { task: new Array<number>(), contact: new Array<number>() };
  for (const tasks of [1000, 3000]) {
    await f.db.execute(sql`INSERT INTO entities (organization_id, entity_type, access_entity_id)
      SELECT ${f.orgA}, 'task', ${project.entityId}::uuid FROM generate_series(1, ${tasks})`);
    await f.db.execute(sql`ANALYZE entities`);
    const ofTask = await explain(readableCondition(scope, sql`${task.entityId}::uuid`));
    const ofContact = await explain(readableCondition(scope, sql`${contact.entityId}::uuid`));
    expect([ofTask.readable, ofContact.readable]).toEqual([true, true]);
    visited.task.push(ofTask.rows);
    visited.contact.push(ofContact.rows);
  }
  // Alice reads every task of the project, but each check looks at one record. The planner may
  // start from her grants instead, which adds a row per grant, not per task.
  expect(visited.task[1]).toBeLessThan(visited.task[0]! + 5);
  expect(visited.contact[1]).toBeLessThan(visited.contact[0]! + 5);
});

test("entityReaders drives from grants for private records instead of scanning all org members", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Private" });
  // Add 500 other human members in orgA who do NOT have grants on this private project.
  await f.db.$client`WITH people AS (
      INSERT INTO "user" (id, name, email)
      SELECT 'reader-' || g, 'Reader ' || g, 'reader-' || g || '@example.com'
      FROM generate_series(1, 500) g RETURNING id),
    memberships AS (
      INSERT INTO member (id, organization_id, user_id, role)
      SELECT 'm-' || id, ${f.orgA}, id, 'member' FROM people RETURNING user_id),
    placed AS (
      SELECT user_id, gen_random_uuid() AS entity_id FROM memberships),
    entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT entity_id, ${f.orgA}, 'actor', entity_id FROM placed)
    INSERT INTO actors (entity_id, organization_id, type, user_id)
    SELECT entity_id, ${f.orgA}, 'human', user_id FROM placed`;
  await f.db.$client`ANALYZE actors, member, entity_grants, entities`;

  const query = dialect.sqlToQuery(entityReaders(f.orgA, sql`${project.entityId}::uuid`));
  // SAFETY: Drizzle supplied these SQL parameters; postgres-js accepts the same bound values.
  const readers = await f.db.$client.unsafe(query.sql, query.params as never[]);
  expect(readers.map((row) => row.entity_id)).toEqual([f.alice]);
  const plan = await explainAnalyze(query.sql, query.params);
  // Before branching on sharing model, entityReaders scanned all 500+ org human actors.
  expect(rowsVisited(plan, (node) => node["Relation Name"] === "actors")).toBeLessThan(20);
});
