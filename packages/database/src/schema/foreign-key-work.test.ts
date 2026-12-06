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
    VALUES (${conversation}, ${f.orgA}, 'channel', false, 'alice', 'Deleted')`;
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
      SELECT gen_random_uuid(), ${f.orgA}, 'channel', false, 'alice', 'c' || g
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

  const { reads, after } = await deleteConversation(
    conversation,
    "messaging_messages",
    async (tx) =>
      (
        await tx`SELECT count(*)::int AS left FROM messaging_messages
        WHERE conversation_id = ${conversation}`
      )[0],
  );

  expect(after).toEqual({ left: 0 });
  // One key check per deleted message: 10,003 index entries. The planner may also find the
  // conversation's messages through an index instead of a scan, which reads 10,001 more: 20,003.
  // Before the index each of the 2 members read all 10,000 messages on top of that: 30,004 or
  // 40,004.
  expect(reads.indexEntries).toBeLessThan(20_100);
});
