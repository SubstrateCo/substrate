import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { expect, test } from "bun:test";

test("channel resource migration preserves IDs, history, membership and cross-organization sharing", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const alice = crypto.randomUUID();
    const bob = crypto.randomUUID();
    const channel = crypto.randomUUID();
    const privateChannel = crypto.randomUUID();
    const dm = crypto.randomUUID();
    const message = crypto.randomUUID();
    const content = async () => ({
      messages: [
        ...(await sql`SELECT id, conversation_id, author_actor_entity_id, author_organization_id, body, created_at, edited_at, deleted_at FROM messaging_messages ORDER BY id`),
      ],
      participants: [
        ...(await sql`SELECT * FROM messaging_participants ORDER BY conversation_id, actor_entity_id`),
      ],
      sharing: [...(await sql`SELECT * FROM messaging_connections ORDER BY conversation_id`)],
    });
    let before: Awaited<ReturnType<typeof content>> | undefined;
    await upgrade({
      after: "0058_petite_gressill",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES ('a', 'A', 'a'), ('b', 'B', 'b')`;
        await sql`INSERT INTO "user" (id, name, email) VALUES
          ('alice', 'Alice', 'alice@example.com'), ('bob', 'Bob', 'bob@example.com')`;
        await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
          VALUES (${alice}, 'a', 'actor', ${alice}), (${bob}, 'b', 'actor', ${bob})`;
        await sql`INSERT INTO actors (entity_id, organization_id, type, user_id)
          VALUES (${alice}, 'a', 'human', 'alice'), (${bob}, 'b', 'human', 'bob')`;
        await sql`INSERT INTO organization_connections (organization_id, partner_organization_id, approval)
          VALUES ('a', 'b', 'active')`;
        await sql`INSERT INTO messaging_conversations (id, organization_id, kind, name, private, created_by)
          VALUES (${channel}, 'a', 'channel', 'Shared launch', false, 'alice'),
            (${privateChannel}, 'a', 'channel', 'Private launch', true, 'alice'),
            (${dm}, 'a', 'dm', NULL, true, 'alice')`;
        await sql`INSERT INTO messaging_participants (conversation_id, organization_id, actor_entity_id, actor_type, consented_at)
          VALUES (${channel}, 'a', ${alice}, 'human', NULL),
            (${channel}, 'b', ${bob}, 'human', now()),
            (${privateChannel}, 'a', ${alice}, 'human', NULL)`;
        await sql`INSERT INTO messaging_messages (id, conversation_id, author_actor_entity_id, author_organization_id, body)
          VALUES (${message}, ${privateChannel}, ${alice}, 'a', 'Keep this history')`;
        await sql`INSERT INTO messaging_connections (conversation_id, host_organization_id, organization_id)
          VALUES (${channel}, 'a', 'b')`;
        before = await content();
      },
    });
    expect(await content()).toEqual(before!);
    expect([
      ...(await sql`SELECT entity_id, title, access_entity_id, archived_at, created_by_actor_entity_id
      FROM entities WHERE entity_type = 'channel' ORDER BY title`),
    ]).toEqual([
      {
        entity_id: privateChannel,
        title: "Private launch",
        access_entity_id: privateChannel,
        archived_at: null,
        created_by_actor_entity_id: alice,
      },
      {
        entity_id: channel,
        title: "Shared launch",
        access_entity_id: channel,
        archived_at: null,
        created_by_actor_entity_id: alice,
      },
    ]);
    expect([
      ...(await sql`SELECT id, channel_entity_id, name FROM messaging_conversations WHERE kind = 'channel' ORDER BY id`),
    ]).toEqual(
      [channel, privateChannel].sort().map((id) => ({ id, channel_entity_id: id, name: null })),
    );
    expect([...(await sql`SELECT entity_id FROM entities WHERE entity_id = ${dm}`)]).toEqual([]);
  });
});
