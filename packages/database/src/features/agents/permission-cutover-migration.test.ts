import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { expect, test } from "bun:test";

test("permission cutover expires only pending routine/watch reports without executing them", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const agentId = crypto.randomUUID();
    const actorId = crypto.randomUUID();
    const conversationId = crypto.randomUUID();
    const requests = new Map<string, string>();
    await upgrade({
      after: "0077_kind_harry_osborn",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES ('a', 'A', 'a')`;
        await sql`INSERT INTO "user" (id, name, email) VALUES ('alice', 'Alice', 'a@example.com')`;
        await sql`INSERT INTO user_agents
          (id, organization_id, user_id, name, instructions, harness, avatar_code)
          VALUES (${agentId}, 'a', 'alice', 'Worker', '', 'opencode', '100000')`;
        await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
          VALUES (${actorId}, 'a', 'actor', ${actorId})`;
        await sql`INSERT INTO actors (entity_id, organization_id, type, user_agent_id)
          VALUES (${actorId}, 'a', 'agent', ${agentId})`;
        await sql`INSERT INTO messaging_conversations (id, organization_id, kind, created_by)
          VALUES (${conversationId}, 'a', 'agent_dm', 'alice')`;
        await sql`INSERT INTO agent_routines
          (organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            name, prompt, cron, timezone, destination_conversation_id, enabled)
          VALUES ('a', ${agentId}, ${actorId}, 'alice', 'Paused', 'Check', '0 9 * * *',
            'UTC', ${conversationId}, false)`;
        await sql`INSERT INTO agent_subscriptions
          (organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            scope, entity_types, groups, instructions, destination_conversation_id, status, pause_reason, created_by)
          VALUES ('a', ${agentId}, ${actorId}, 'alice', 'type', '["task"]'::jsonb,
            '["progress"]'::jsonb, 'Watch', ${conversationId}, 'paused', 'owner', 'owner')`;
        for (const [name, kind, tool, status] of [
          ["routine report", "routine", "reply", "pending"],
          ["watch report", "subscription", "reply", "pending"],
          ["deletion", "routine", "delete_records", "pending"],
          ["direct report", "dm", "reply", "pending"],
          ["executed report", "routine", "reply", "executed"],
        ]) {
          const sessionId = crypto.randomUUID();
          const turnId = crypto.randomUUID();
          const requestId = crypto.randomUUID();
          requests.set(name!, requestId);
          await sql`INSERT INTO agent_sessions
            (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id, key, kind)
            VALUES (${sessionId}, 'a', ${agentId}, ${actorId}, 'alice', ${`${kind}:${sessionId}`}, ${kind!})`;
          await sql`INSERT INTO agent_turns
            (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
              session_id, folder_key, kind, status)
            VALUES (${turnId}, 'a', ${agentId}, ${actorId}, 'alice', ${sessionId}, ${turnId}, 'unattended', 'completed')`;
          await sql`INSERT INTO agent_requests
            (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
              session_key, turn_id, kind, mode, payload, proposed_action, action_hash, status)
            VALUES (${requestId}, 'a', ${agentId}, ${actorId}, 'alice', ${`${kind}:${sessionId}`},
              ${turnId}, 'proposal', 'async', '{}'::jsonb, ${sql.json({ tool: tool!, input: {} })},
              'hash', ${status!})`;
        }
      },
    });
    const rows = await sql`SELECT id, status, resolved_at FROM agent_requests`;
    const request = (name: string) => rows.find((row) => row.id === requests.get(name));
    for (const name of ["routine report", "watch report"])
      expect(request(name)).toMatchObject({ status: "expired", resolved_at: expect.any(Date) });
    for (const name of ["deletion", "direct report"])
      expect(request(name)).toMatchObject({ status: "pending", resolved_at: null });
    expect(request("executed report")).toMatchObject({ status: "executed" });
    expect(await sql`SELECT id FROM messaging_messages`).toHaveLength(0);
    expect([
      ...(await sql`SELECT enabled, approved_revision, pause_reason, paused_at FROM agent_routines`),
    ]).toMatchObject([
      {
        enabled: false,
        approved_revision: null,
        pause_reason: "owner",
        paused_at: expect.any(Date),
      },
    ]);
    expect([
      ...(await sql`SELECT status, pause_reason, paused_at FROM agent_subscriptions`),
    ]).toMatchObject([{ status: "paused", pause_reason: "owner", paused_at: expect.any(Date) }]);
  });
});
