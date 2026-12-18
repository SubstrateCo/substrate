import { ownedAgent } from "../testing/agent-work/agents";
import { setupDatabase } from "../testing/database/database";
import { expect, test } from "bun:test";
import type postgres from "postgres";

const f = setupDatabase();

class Rollback extends Error {}

/**
 * Deletes the conversation in a transaction that rolls back, and returns what its foreign-key
 * checks and cascades read from the table: by sequential scan, and as index entries.
 */
async function deleteConversation<T>(
  conversation: string,
  table: string,
  check: (sql: postgres.TransactionSql) => Promise<T>,
) {
  let reads = { seqScans: 0, seqRows: 0, indexEntries: 0 };
  let after: T | undefined;
  await f.db.$client
    .begin(async (sql) => {
      const counts = async () => {
        const [row] = await sql<{ seq_scan: string; seq_tup_read: string; entries: string }[]>`
          SELECT seq_scan, seq_tup_read, (SELECT sum(pg_stat_get_xact_tuples_returned(indexrelid))
            FROM pg_index WHERE indrelid = relid) AS entries
          FROM pg_stat_xact_user_tables WHERE relname = ${table}`;
        return {
          seqScans: Number(row!.seq_scan),
          seqRows: Number(row!.seq_tup_read),
          indexEntries: Number(row!.entries),
        };
      };
      // These counters also hold what this connection's earlier transactions read, until the
      // server flushes them, which it does at most about once a second. Count from here.
      const before = await counts();
      await sql`DELETE FROM messaging_conversations WHERE id = ${conversation}`;
      const done = await counts();
      reads = {
        seqScans: done.seqScans - before.seqScans,
        seqRows: done.seqRows - before.seqRows,
        indexEntries: done.indexEntries - before.indexEntries,
      };
      after = await check(sql);
      throw new Rollback();
    })
    .catch((error: Error) => {
      if (!(error instanceof Rollback)) throw error;
    });
  return { reads, after };
}

async function conversationWithMessages(count: number) {
  const conversation = crypto.randomUUID();
  const messages = Array.from({ length: count }, () => crypto.randomUUID());
  await f.db.$client`INSERT INTO messaging_conversations
      (id, organization_id, kind, private, created_by, name)
    VALUES (${conversation}, ${f.orgA}, 'group', true, 'alice', 'Deleted')`;
  await f.db.$client`INSERT INTO messaging_messages (id, conversation_id, author_actor_entity_id,
      author_organization_id, body, created_at)
    SELECT id, ${conversation}, ${f.alice}, ${f.orgA}, 'bye', now() + ordinality * interval '1 ms'
    FROM unnest(${messages}::uuid[]) WITH ORDINALITY id`;
  return { conversation, messages };
}

test("deleting a conversation finds its calls through indexes, not a scan per message", async () => {
  const sql = f.db.$client;
  // 100 other conversations of 200 messages, each message with an ended call; every tenth call
  // is a thread call.
  await sql`WITH c AS (
      INSERT INTO messaging_conversations (id, organization_id, kind, private, created_by, name)
      SELECT gen_random_uuid(), ${f.orgA}, 'group', true, 'alice', 'c' || g
      FROM generate_series(1, 100) g RETURNING id),
    m AS (
      INSERT INTO messaging_messages (id, conversation_id, author_actor_entity_id,
        author_organization_id, body)
      SELECT gen_random_uuid(), c.id, ${f.alice}, ${f.orgA}, 'hi'
      FROM c, generate_series(1, 200) g RETURNING id, conversation_id)
    INSERT INTO meeting_calls (organization_id, conversation_id, message_id, thread_id,
      scope_thread_id, host_actor_entity_id, host_organization_id, ended_at)
    SELECT ${f.orgA}, conversation_id, id, thread, thread, ${f.alice}, ${f.orgA}, now()
    FROM (SELECT m.*, CASE WHEN row_number() OVER () % 10 = 0 THEN id END AS thread FROM m) s`;
  const { conversation, messages } = await conversationWithMessages(50);
  // A thread call in the conversation: its chat message and the thread it belongs to.
  await sql`INSERT INTO meeting_calls (organization_id, conversation_id, message_id, thread_id,
      scope_thread_id, host_actor_entity_id, host_organization_id, ended_at)
    VALUES (${f.orgA}, ${conversation}, ${messages[1]!}, ${messages[0]!}, ${messages[0]!},
      ${f.alice}, ${f.orgA}, now())`;
  await sql`ANALYZE meeting_calls, messaging_messages, messaging_conversations`;

  const { reads, after } = await deleteConversation(conversation, "meeting_calls", async (tx) => [
    ...(await tx`SELECT message_id FROM meeting_calls WHERE conversation_id IS NULL`),
  ]);

  // The call outlives its conversation so its media cleanup still runs.
  expect(after).toEqual([{ message_id: messages[1] }]);
  // Before the index each of the 50 message deletes and the conversation delete scanned all
  // 20,001 calls: 51 scans, 1,020,051 rows.
  expect(reads).toMatchObject({ seqScans: 0, seqRows: 0 });
});

test("deleting an agent conversation reads each message's requests, not all of them", async () => {
  const agent = await ownedAgent(f);
  const { conversation, messages } = await conversationWithMessages(2_000);
  // 300 requests, each anchored on a message, in a conversation of 2,000 messages.
  await f.db.$client`INSERT INTO agent_requests (organization_id, user_agent_id, owner_user_id,
      agent_actor_entity_id, session_key, turn_id, kind, mode, conversation_id,
      anchor_message_id, payload)
    SELECT ${f.orgA}, ${agent.agentId}, 'alice', ${agent.actorId}, 'dm', gen_random_uuid(),
      'question', 'async', ${conversation}, (${messages}::uuid[])[g * 6], '{}'
    FROM generate_series(1, 300) g`;
  // The workspace's other requests: the table is never pruned.
  await f.db.$client`INSERT INTO agent_requests (organization_id, user_agent_id, owner_user_id,
      agent_actor_entity_id, session_key, turn_id, kind, mode, payload)
    SELECT ${f.orgA}, ${agent.agentId}, 'alice', ${agent.actorId}, 'routine', gen_random_uuid(),
      'question', 'async', '{}'
    FROM generate_series(1, 30_000) g`;
  await f.db.$client`ANALYZE agent_requests, messaging_messages`;

  const { reads, after } = await deleteConversation(
    conversation,
    "agent_requests",
    async (tx) =>
      (
        await tx`SELECT count(*)::int AS left FROM agent_requests WHERE conversation_id IS NOT NULL`
      )[0],
  );

  expect(after).toEqual({ left: 0 });
  expect(reads).toMatchObject({ seqScans: 0 });
  // Before the indexes each message delete read all 300 requests of the conversation, once for
  // its anchor and once for its thread: 1,200,300 index entries. After: 600.
  expect(reads.indexEntries).toBeLessThanOrEqual(600);
});

type Reads = { seqScans: number; seqRows: number; indexEntries: number };

/**
 * Runs `remove` in a transaction that rolls back, and returns what its foreign-key checks and
 * cascades read from each table: by sequential scan, and as index entries.
 */
async function deleteReads(
  tables: string[],
  remove: (sql: postgres.TransactionSql) => Promise<postgres.Row[]>,
) {
  const reads = new Map<string, Reads>();
  await f.db.$client
    .begin(async (sql) => {
      const counts = async () =>
        new Map(
          (
            await sql<
              { relname: string; seq_scan: string; seq_tup_read: string; entries: string }[]
            >`
              SELECT relname, seq_scan, seq_tup_read, (SELECT sum(pg_stat_get_xact_tuples_returned(indexrelid))
                FROM pg_index WHERE indrelid = relid) AS entries
              FROM pg_stat_xact_user_tables WHERE relname IN ${sql(tables)}`
          ).map((row) => [
            row.relname,
            {
              seqScans: Number(row.seq_scan),
              seqRows: Number(row.seq_tup_read),
              indexEntries: Number(row.entries),
            },
          ]),
        );
      // Count from here: the counters also hold this connection's earlier transactions.
      const before = await counts();
      await remove(sql);
      const done = await counts();
      for (const table of tables) {
        const [start, end] = [before.get(table)!, done.get(table)!];
        reads.set(table, {
          seqScans: end.seqScans - start.seqScans,
          seqRows: end.seqRows - start.seqRows,
          indexEntries: end.indexEntries - start.indexEntries,
        });
      }
      throw new Rollback();
    })
    .catch((error: Error) => {
      if (!(error instanceof Rollback)) throw error;
    });
  return reads;
}

/**
 * People with an actor each, spread over many organizations. A foreign-key check runs a generic
 * plan, which estimates a key's rows from the number of distinct keys: with one key in the whole
 * table it would read the table even with an index.
 */
async function spreadActors(organizations: number, perOrganization: number) {
  const sql = f.db.$client;
  await sql`INSERT INTO organization (id, name, slug)
    SELECT 'spread-' || g, 'Spread', 'spread-' || g FROM generate_series(1, ${organizations}) g`;
  return sql<{ organization_id: string; entity_id: string }[]>`
    WITH person AS (
      INSERT INTO "user" (id, name, email)
      SELECT 'spread-' || g, 'Spread', 'spread-' || g || '@example.com'
      FROM generate_series(1, ${organizations * perOrganization}) g RETURNING id),
    placed AS (
      SELECT id AS user_id, gen_random_uuid() AS entity_id,
        'spread-' || (row_number() OVER () % ${organizations} + 1) AS organization_id
      FROM person),
    entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT entity_id, organization_id, 'actor', entity_id FROM placed)
    INSERT INTO actors (entity_id, organization_id, type, user_id)
    SELECT entity_id, organization_id, 'human', user_id FROM placed
    RETURNING organization_id, entity_id`;
}

/** Calls, endpoints, rings and attachments of 2,000 actors in 200 organizations: 5 of each. */
async function actorWork() {
  const sql = f.db.$client;
  const people = await spreadActors(200, 10);
  const organizations = people.map((person) => person.organization_id);
  const actorIds = people.map((person) => person.entity_id);
  await sql`WITH person AS (
      SELECT * FROM unnest(${organizations}::text[], ${actorIds}::uuid[]) AS p(organization_id, actor),
        generate_series(1, 5)),
    c AS (
      INSERT INTO meeting_calls (organization_id, host_organization_id, host_actor_entity_id, ended_at)
      SELECT organization_id, organization_id, actor, now() FROM person
      RETURNING organization_id, id, host_actor_entity_id AS actor),
    e AS (
      INSERT INTO meeting_endpoints (organization_id, call_id, actor_organization_id,
        actor_entity_id, ended_at)
      SELECT organization_id, id, organization_id, actor, now() FROM c
      RETURNING organization_id, call_id, id, actor_entity_id AS actor)
    INSERT INTO meeting_rings (organization_id, call_id, caller_endpoint_id,
      caller_organization_id, caller_actor_entity_id, target_organization_id,
      target_actor_entity_id, state, expires_at)
    SELECT organization_id, call_id, id, organization_id, actor, organization_id, actor,
      'expired', now() FROM e`;
  const conversation = crypto.randomUUID();
  await sql`INSERT INTO messaging_conversations (id, organization_id, kind, private, created_by, name)
    VALUES (${conversation}, ${f.orgA}, 'group', true, 'alice', 'Files')`;
  await sql`WITH person AS (
      SELECT * FROM unnest(${organizations}::text[], ${actorIds}::uuid[]) AS p(organization_id, actor),
        generate_series(1, 5)),
    item AS (
      SELECT organization_id, actor, gen_random_uuid() AS file, gen_random_uuid() AS message,
        gen_random_uuid() AS entity FROM person),
    file AS (
      INSERT INTO stored_files (id, organization_id, uploaded_by_actor_entity_id, purpose,
        filename, content_type, size, object_key, sha256)
      SELECT file, organization_id, actor, 'file', 'f.txt', 'text/plain', 1, file::text, 'x'
      FROM item),
    message AS (
      INSERT INTO messaging_messages (id, conversation_id, author_actor_entity_id,
        author_organization_id, body)
      SELECT message, ${conversation}, actor, organization_id, 'file' FROM item),
    entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT entity, organization_id, 'project', entity FROM item),
    message_attachment AS (
      INSERT INTO message_attachments (conversation_id, message_id, file_organization_id,
        file_id, file_purpose, added_by_actor_entity_id, position)
      SELECT ${conversation}, message, organization_id, file, 'file', actor, 0 FROM item)
    INSERT INTO entity_attachments (organization_id, entity_id, file_organization_id, file_id,
      file_purpose, added_by_actor_entity_id, position)
    SELECT organization_id, entity, organization_id, file, 'file', actor, 0 FROM item`;
  await sql`ANALYZE meeting_calls, meeting_endpoints, meeting_rings, message_attachments,
    entity_attachments`;
}

// Before the indexes, each of these checks read its whole table once per deleted actor: 10,000
// rows in each table here.
test.each([
  "meeting_calls",
  "meeting_endpoints",
  "meeting_rings",
  "message_attachments",
  "entity_attachments",
])("deleting an actor checks %s through an index, not a scan", async (table) => {
  await actorWork();
  const reads = await deleteReads(
    [table],
    (sql) => sql`DELETE FROM entities WHERE entity_id = ${f.bob}`,
  );
  expect(reads.get(table)).toMatchObject({ seqScans: 0, seqRows: 0 });
});

test.each(["meeting_rings", "meeting_demands"])(
  "deleting an endpoint checks %s through an index, not a scan",
  async (table) => {
    const sql = f.db.$client;
    // One call with 5,000 ended endpoints; each rings once and demands the next one's media.
    const [call] = await sql<{ id: string }[]>`
      INSERT INTO meeting_calls (organization_id, host_organization_id, host_actor_entity_id)
      VALUES (${f.orgA}, ${f.orgA}, ${f.alice}) RETURNING id`;
    await sql`WITH e AS (
        INSERT INTO meeting_endpoints (organization_id, call_id, actor_organization_id,
          actor_entity_id, ended_at)
        SELECT ${f.orgA}, ${call!.id}, ${f.orgA}, ${f.alice}, now()
        FROM generate_series(1, 5000) RETURNING id),
      pair AS (SELECT id, lead(id) OVER (ORDER BY id) AS next FROM e),
      ring AS (
        INSERT INTO meeting_rings (organization_id, call_id, caller_endpoint_id,
          caller_organization_id, caller_actor_entity_id, target_organization_id,
          target_actor_entity_id, state, expires_at)
        SELECT ${f.orgA}, ${call!.id}, id, ${f.orgA}, ${f.alice}, ${f.orgA}, ${f.bob},
          'expired', now() FROM pair)
      INSERT INTO meeting_demands (organization_id, receiver_endpoint_id, source_endpoint_id, kind)
      SELECT ${f.orgA}, id, next, 'audio' FROM pair WHERE next IS NOT NULL`;
    const [unused] = await sql<{ id: string }[]>`
      INSERT INTO meeting_endpoints (organization_id, call_id, actor_organization_id,
        actor_entity_id, ended_at)
      VALUES (${f.orgA}, ${call!.id}, ${f.orgA}, ${f.alice}, now()) RETURNING id`;
    await sql`ANALYZE meeting_rings, meeting_demands`;

    const reads = await deleteReads(
      [table],
      (tx) => tx`DELETE FROM meeting_endpoints WHERE id = ${unused!.id}`,
    );

    // Before the indexes, each check read all 5,000 rows.
    expect(reads.get(table)).toMatchObject({ seqScans: 0, seqRows: 0 });
  },
);

test.each(["messaging_participants", "messaging_sharing_events"])(
  "deleting an organization checks %s through an index, not a scan",
  async (table) => {
    const sql = f.db.$client;
    const people = await spreadActors(200, 10);
    const conversations = Array.from({ length: 5 }, () => crypto.randomUUID());
    await sql`INSERT INTO messaging_conversations (id, organization_id, kind, private, created_by, name)
      SELECT id, ${f.orgA}, 'group', true, 'alice', 'Shared'
      FROM unnest(${conversations}::uuid[]) id`;
    // Each of the 2,000 people is in all 5 conversations; each of their organizations shared
    // each conversation with the next organization.
    await sql`WITH person AS (
        SELECT * FROM unnest(${people.map((p) => p.organization_id)}::text[],
          ${people.map((p) => p.entity_id)}::uuid[]) AS p(organization_id, actor)),
      participant AS (
        INSERT INTO messaging_participants (conversation_id, organization_id, actor_entity_id,
          actor_type)
        SELECT conversation, organization_id, actor, 'human'
        FROM person, unnest(${conversations}::uuid[]) conversation)
      INSERT INTO messaging_sharing_events (conversation_id, organization_id, user_id, action,
        target_organization_id)
      SELECT conversation, organization_id, 'alice', 'shared',
        'spread-' || (split_part(organization_id, '-', 2)::int % 200 + 1)
      FROM (SELECT DISTINCT organization_id FROM person) o,
        unnest(${conversations}::uuid[]) conversation, generate_series(1, 10)`;
    await sql`INSERT INTO organization (id, name, slug) VALUES ('gone', 'Gone', 'gone')`;
    await sql`ANALYZE messaging_participants, messaging_sharing_events`;

    const reads = await deleteReads(
      [table],
      (tx) => tx`DELETE FROM organization WHERE id = 'gone'`,
    );

    // Before the indexes the participant check read all 10,000 rows, and each of the two event
    // checks read all 10,000 events.
    expect(reads.get(table)).toMatchObject({ seqScans: 0, seqRows: 0 });
  },
);

test.each([
  ["company", "crm_deals"],
  ["contact", "crm_deal_contacts"],
] as const)("deleting a %s checks %s through an index, not a scan", async (type, table) => {
  const sql = f.db.$client;
  // 2,000 companies and 2,000 contacts; 10,000 deals, each with a company and a contact.
  await sql`WITH company AS (
      SELECT gen_random_uuid() AS id FROM generate_series(1, 2000)),
    contact AS (SELECT gen_random_uuid() AS id FROM generate_series(1, 2000)),
    company_entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT id, ${f.orgA}, 'company', id FROM company),
    contact_entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT id, ${f.orgA}, 'contact', id FROM contact),
    company_row AS (
      INSERT INTO companies (entity_id, organization_id, entity_type)
      SELECT id, ${f.orgA}, 'company' FROM company),
    contact_row AS (
      INSERT INTO contacts (entity_id, organization_id) SELECT id, ${f.orgA} FROM contact),
    stage AS (
      INSERT INTO crm_stages (organization_id, name, position) VALUES (${f.orgA}, 'Lead', 0)
      RETURNING id),
    deal AS (
      SELECT gen_random_uuid() AS id, (SELECT array_agg(id) FROM company) AS companies,
        (SELECT array_agg(id) FROM contact) AS contacts, g
      FROM generate_series(1, 10000) g),
    deal_entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT id, ${f.orgA}, 'deal', id FROM deal),
    deal_row AS (
      INSERT INTO crm_deals (entity_id, organization_id, entity_type, company_entity_id, stage_id)
      SELECT id, ${f.orgA}, 'deal', companies[g % 2000 + 1], (SELECT id FROM stage) FROM deal)
    INSERT INTO crm_deal_contacts (organization_id, deal_entity_id, contact_entity_id)
    SELECT ${f.orgA}, id, contacts[g % 2000 + 1] FROM deal`;
  const unused = crypto.randomUUID();
  await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
    VALUES (${unused}, ${f.orgA}, ${type}, ${unused})`;
  if (type === "company")
    await sql`INSERT INTO companies (entity_id, organization_id, entity_type)
      VALUES (${unused}, ${f.orgA}, 'company')`;
  else await sql`INSERT INTO contacts (entity_id, organization_id) VALUES (${unused}, ${f.orgA})`;
  await sql`ANALYZE crm_deals, crm_deal_contacts`;

  const reads = await deleteReads(
    [table],
    (tx) => tx`DELETE FROM entities WHERE entity_id = ${unused}`,
  );

  // Before the indexes the check read all 10,000 rows of the organization.
  expect(reads.get(table)).toMatchObject({ seqScans: 0, seqRows: 0 });
});

test("deleting an agent checks for its actor through an index, not a scan", async () => {
  const sql = f.db.$client;
  // 2,000 agents of Alice in 200 organizations, each with its actor. With few organizations a
  // skip scan of the actors' (organization, agent) key finds the actor cheaply; with many it
  // reads the table.
  await sql`INSERT INTO organization (id, name, slug)
    SELECT 'spread-' || g, 'Spread', 'spread-' || g FROM generate_series(1, 200) g`;
  await sql`WITH agent AS (
      INSERT INTO user_agents (user_id, organization_id, name, instructions, avatar_code, harness)
      SELECT 'alice', 'spread-' || (g % 200 + 1), 'Agent ' || g, '', '100000', 'claude'
      FROM generate_series(1, 2000) g RETURNING id, organization_id),
    placed AS (SELECT id, organization_id, gen_random_uuid() AS entity_id FROM agent),
    entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT entity_id, organization_id, 'actor', entity_id FROM placed)
    INSERT INTO actors (entity_id, organization_id, type, user_agent_id)
    SELECT entity_id, organization_id, 'agent', id FROM placed`;
  const [unused] = await sql<{ id: string }[]>`
    INSERT INTO user_agents (user_id, organization_id, name, instructions, avatar_code, harness)
    VALUES ('alice', ${f.orgA}, 'Unused', '', '100000', 'claude') RETURNING id`;
  await sql`ANALYZE actors`;

  const reads = await deleteReads(
    ["actors"],
    (tx) => tx`DELETE FROM user_agents WHERE id = ${unused!.id}`,
  );

  // Before the index the check read all 2,003 actors.
  expect(reads.get("actors")).toMatchObject({ seqScans: 0, seqRows: 0 });
});

test("deleting a conversation checks settled messages, not every message per member", async () => {
  await conversationWithMessages(50_000);
  const { conversation, messages } = await conversationWithMessages(10_000);
  await f.db.$client`INSERT INTO messaging_participants
      (conversation_id, organization_id, actor_entity_id, actor_type)
    VALUES (${conversation}, ${f.orgA}, ${f.alice}, 'human'),
      (${conversation}, ${f.orgA}, ${f.bob}, 'human')`;
  await f.db.$client`UPDATE messaging_messages SET settled_at = now(),
      settled_by_actor_entity_id = ${f.bob} WHERE id = ${messages[0]!}`;
  await f.db.$client`ANALYZE messaging_messages, messaging_participants`;

  // Isolate the settled-by FK check from the message deletes' self-reference checks.
  // Bob settled the root; removing Alice must not read every message in the conversation.
  const settlementReads = await deleteReads(["messaging_messages"], async (tx) => {
    const removed = await tx`DELETE FROM messaging_participants
      WHERE conversation_id = ${conversation} AND actor_entity_id = ${f.alice}
      RETURNING actor_entity_id`;
    expect([...removed]).toEqual([{ actor_entity_id: f.alice }]);
    return removed;
  });
  expect(settlementReads.get("messaging_messages")).toMatchObject({ seqScans: 0, seqRows: 0 });
  expect(settlementReads.get("messaging_messages")!.indexEntries).toBeLessThanOrEqual(1);

  const { after } = await deleteConversation(
    conversation,
    "messaging_messages",
    async (tx) =>
      (
        await tx`SELECT count(*)::int AS left FROM messaging_messages
        WHERE conversation_id = ${conversation}`
      )[0],
  );

  expect(after).toEqual({ left: 0 });
});

test("deleting an entity checks idempotent_requests through an index, not a scan", async () => {
  const sql = f.db.$client;
  // 5,000 ledger rows across 500 entities in the org so a generic FK plan uses the partial index.
  await sql`WITH ids AS (SELECT gen_random_uuid() AS id FROM generate_series(1, 500)),
    entity AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
      SELECT id, ${f.orgA}, 'project', id FROM ids
      RETURNING entity_id)
    INSERT INTO idempotent_requests
      (organization_id, actor_entity_id, operation, request_id, fingerprint, entity_id)
    SELECT ${f.orgA}, ${f.alice}, 'create_task', gen_random_uuid(), 'fp', entity_id
    FROM entity, generate_series(1, 10)`;
  const unused = crypto.randomUUID();
  await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
    VALUES (${unused}, ${f.orgA}, 'project', ${unused})`;
  await sql`ANALYZE idempotent_requests, entities`;

  const reads = await deleteReads(
    ["idempotent_requests"],
    (tx) => tx`DELETE FROM entities WHERE entity_id = ${unused}`,
  );

  // Before idempotent_request_entity_idx the FK check scanned all 5,000 ledger rows.
  expect(reads.get("idempotent_requests")).toMatchObject({ seqScans: 0, seqRows: 0 });
});

test("deleting a channel cascades to messaging_conversations through an index, not a scan", async () => {
  const sql = f.db.$client;
  await sql`WITH ch AS (
      SELECT gen_random_uuid() AS id, g FROM generate_series(1, 2000) g),
    e AS (
      INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
      SELECT id, ${f.orgA}, 'channel', id, 'Chan ' || g FROM ch),
    mc AS (
      INSERT INTO messaging_channels (entity_id, organization_id)
      SELECT id, ${f.orgA} FROM ch)
    INSERT INTO messaging_conversations (id, organization_id, kind, channel_entity_id, private, created_by)
    SELECT id, ${f.orgA}, 'channel', id, false, 'alice' FROM ch`;
  const target = crypto.randomUUID();
  await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
    VALUES (${target}, ${f.orgA}, 'channel', ${target}, 'Target')`;
  await sql`INSERT INTO messaging_channels (entity_id, organization_id)
    VALUES (${target}, ${f.orgA})`;
  await sql`INSERT INTO messaging_conversations (id, organization_id, kind, channel_entity_id, private, created_by)
    VALUES (${target}, ${f.orgA}, 'channel', ${target}, false, 'alice')`;
  await sql`ANALYZE messaging_conversations, messaging_channels, entities`;

  const reads = await deleteReads(
    ["messaging_conversations"],
    (tx) => tx`DELETE FROM entities WHERE entity_id = ${target}`,
  );

  // Before messaging_conversations_channel_idx the cascade scanned all 2,001 conversations.
  expect(reads.get("messaging_conversations")).toMatchObject({ seqScans: 0, seqRows: 0 });
});
