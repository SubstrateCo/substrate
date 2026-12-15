import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { expect, test } from "bun:test";

test("deleted and missing agents leave conversations without changing live members or history", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const conversationId = crypto.randomUUID();
    const ids = new Map(
      ["deleted", "missing", "disabled", "live", "human", "left"].map((name) => [
        name,
        crypto.randomUUID(),
      ]),
    );
    const deletedAt = new Date("2026-12-01T00:00:00Z");
    const leftAt = new Date("2026-11-01T00:00:00Z");
    const consentedAt = new Date("2026-10-01T00:00:00Z");
    await upgrade({
      after: "0072_relationship_write_guards",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES ('a', 'A', 'a')`;
        await sql`INSERT INTO "user" (id, name, email) VALUES ('alice', 'Alice', 'a@example.com')`;
        await sql`INSERT INTO messaging_conversations (id, organization_id, kind, created_by)
          VALUES (${conversationId}, 'a', 'group', 'alice')`;
        for (const [name, actorId] of ids) {
          const human = name === "human";
          const agentId = !human && name !== "missing" ? crypto.randomUUID() : null;
          if (agentId)
            await sql`INSERT INTO user_agents
              (id, organization_id, user_id, name, instructions, harness, avatar_code, enabled, deleted_at)
              VALUES (${agentId}, 'a', 'alice', ${name}, '', 'opencode', '100000',
                ${name === "live"}, ${name === "deleted" || name === "left" ? deletedAt : null})`;
          await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
            VALUES (${actorId}, 'a', 'actor', ${actorId})`;
          await sql`INSERT INTO actors (entity_id, organization_id, type, user_id, user_agent_id)
            VALUES (${actorId}, 'a', ${human ? "human" : "agent"}, ${human ? "alice" : null}, ${agentId})`;
          await sql`INSERT INTO messaging_participants
            (conversation_id, organization_id, actor_entity_id, actor_type, consented_at, left_at)
            VALUES (${conversationId}, 'a', ${actorId}, ${human ? "human" : "agent"},
              ${consentedAt}, ${name === "left" ? leftAt : null})`;
        }
        await sql`INSERT INTO messaging_messages
          (conversation_id, author_actor_entity_id, author_organization_id, body)
          VALUES (${conversationId}, ${ids.get("deleted")!}, 'a', 'Keep shared history')`;
      },
    });
    const rows =
      await sql`SELECT actor_entity_id, left_at, consented_at FROM messaging_participants`;
    const participation = (name: string) =>
      rows.find((row) => row.actor_entity_id === ids.get(name));
    expect(participation("deleted")).toMatchObject({ left_at: deletedAt, consented_at: null });
    expect(participation("missing")).toMatchObject({
      left_at: expect.any(Date),
      consented_at: null,
    });
    expect(participation("left")).toMatchObject({ left_at: leftAt, consented_at: null });
    for (const name of ["disabled", "live", "human"])
      expect(participation(name)).toMatchObject({ left_at: null, consented_at: consentedAt });
    expect([...(await sql`SELECT body FROM messaging_messages`)]).toEqual([
      { body: "Keep shared history" },
    ]);
    expect(await sql`SELECT entity_id FROM actors`).toHaveLength(ids.size);
  });
});
