import { rootEntityValues } from "../../core/entities/identity";
import { actors, entities, member, user } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { createAcceptedMessagingService } from "../../testing/messaging";
import { explainAnalyze, rowsVisited } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { createContextService } from "./service";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

async function suggestions(conversationId: string, kind: "thread" | "person" | "task", query = "") {
  const rec = recordQueries();
  const rows = await createContextService(rec.db, {
    userId: "alice",
    organizationId: f.orgA,
  }).search({
    query,
    ...(kind === "thread" ? { kind } : { kinds: [kind] }),
    conversationId,
    picker: {},
  });
  let visits = 0;
  for (const [i, statement] of rec.queries.entries()) {
    const plan = await explainAnalyze(statement, rec.parameters[i]!);
    visits += rowsVisited(plan, (node) => node["Relation Name"] === "messaging_messages");
  }
  return { rows, visits };
}

test("task suggestions skip messages that reference only other record types", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Tasks" });
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Project" });
  await alice.tasks.create({ projectEntityId: project.entityId, title: "Alpha" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Zeta" });
  await threads(channel.id, 500);
  await f.db.execute(sql`insert into message_entity_references
    (organization_id,conversation_id,message_id,entity_id,entity_type,purpose,created_by_actor_entity_id)
    select ${f.orgA},conversation_id,id,${project.entityId},'project','association',${f.alice}
    from messaging_messages where conversation_id=${channel.id}`);
  const message = await chat.sendMessage(channel.id, "Work");
  await f.context().attach(message.id, task.entityId);
  await f.db.execute(sql`analyze messaging_messages`);
  await f.db.execute(sql`analyze message_entity_references`);
  const { rows, visits } = await suggestions(channel.id, "task");
  expect(rows.map((row) => row.title)).toEqual(["Zeta", "Alpha"]);
  expect(visits).toBeLessThan(100);
});

async function threads(id: string, count: number) {
  await f.db.execute(sql`INSERT INTO messaging_messages
    (id, conversation_id, author_actor_entity_id, author_organization_id, body)
    SELECT gen_random_uuid(), ${id}, ${f.alice}, ${f.orgA}, 'Launch ' || g
    FROM generate_series(1, ${count}::int) g`);
  await f.db.execute(sql`INSERT INTO messaging_messages
    (id, conversation_id, author_actor_entity_id, author_organization_id, body, thread_id)
    SELECT gen_random_uuid(), conversation_id, author_actor_entity_id, author_organization_id, 'yes', id
    FROM messaging_messages WHERE conversation_id = ${id} AND thread_id IS NULL`);
}

test("a full local picker page avoids work proportional to other channels' threads", async () => {
  const scope = { userId: "alice", organizationId: f.orgA };
  const chat = createAcceptedMessagingService(f.db, scope);
  const local = await chat.createConversation({ kind: "channel", name: "Local" });
  const remote = await chat.createConversation({ kind: "channel", name: "Other" });
  await threads(local.id, 50);
  await threads(remote.id, 3000);
  await f.db.execute(sql`analyze messaging_messages`);
  const { rows, visits } = await suggestions(local.id, "thread");
  expect(rows).toHaveLength(30);
  expect(rows.every((row) => row.conversationId === local.id)).toBe(true);
  expect(visits).toBeLessThan(1000);
});

test("people suggestions avoid scanning channel history per eligible reader or for a single match", async () => {
  const chat = createAcceptedMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
  const channel = await chat.createConversation({ kind: "channel", name: "Public" });
  await threads(channel.id, 500);
  await f.db.execute(sql`analyze messaging_messages`);
  const ids = Array.from({ length: 10 }, (_, i) => ({
    userId: `reader${i}`,
    entityId: crypto.randomUUID(),
    organizationId: f.orgA,
  }));
  await f.db.insert(user).values(
    ids.map(({ userId: id }) => ({
      id,
      name: id,
      email: `${id}@example.com`,
      emailVerified: true,
    })),
  );
  await f.db.insert(member).values(
    ids.map(({ userId, organizationId }) => ({
      id: userId,
      userId,
      organizationId,
      role: "member",
    })),
  );
  await f.db
    .insert(entities)
    .values(ids.map(({ entityId }) => rootEntityValues(f.orgA, "actor", entityId)));
  await f.db.insert(actors).values(ids.map((row) => ({ ...row, type: "human" as const })));
  const all = await suggestions(channel.id, "person");
  expect(all.rows).toHaveLength(ids.length + 2);
  expect(all.rows[0]?.id).toBe(f.alice);
  expect(all.visits).toBeLessThan(1500);
  const one = await suggestions(channel.id, "person", "Ali");
  expect(one.rows.map((row) => row.id)).toEqual([f.alice]);
  expect(one.visits).toBe(0);
});
