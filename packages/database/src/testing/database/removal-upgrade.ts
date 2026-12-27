import { rejection } from "../rejection";
import { withMigrationUpgrade } from "./migration-upgrade";
import { expect } from "bun:test";

export function checkRoutineRemoval(input: {
  after: string;
  org: string;
  removed: string[];
  prompt: string;
  keptPrompt: string;
  cron: string;
}) {
  const { org, removed, after } = input;
  const kept = crypto.randomUUID();
  return withMigrationUpgrade(async (sql, upgrade) => {
    const owner = crypto.randomUUID();
    const actor = crypto.randomUUID();
    const agent = crypto.randomUUID();
    const conversation = crypto.randomUUID();
    const routines = [...removed, kept];
    let preserved: object[] = [];
    await upgrade({
      after,
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
        await sql`INSERT INTO "user" (id, name, email) VALUES (${org}, 'Owner', ${`${org}@example.test`})`;
        await sql`INSERT INTO member (id, user_id, organization_id, role) VALUES (${org}, ${org}, ${org}, 'owner')`;
        for (const id of [owner, actor])
          await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
            VALUES (${id}, ${org}, 'actor', ${id})`;
        await sql`INSERT INTO user_agents (id, user_id, organization_id, name, instructions, harness, avatar_code)
          VALUES (${agent}, ${org}, ${org}, 'Agent', 'Keep instructions', 'claude', '100000')`;
        await sql`INSERT INTO actors (entity_id, organization_id, type, user_id, user_agent_id)
          VALUES (${owner}, ${org}, 'human', ${org}, NULL), (${actor}, ${org}, 'agent', NULL, ${agent})`;
        await sql`INSERT INTO messaging_conversations (id, organization_id, kind, name, created_by)
          VALUES (${conversation}, ${org}, 'group', 'Keep messages', ${org})`;
        for (const [index, id] of routines.entries()) {
          const session = crypto.randomUUID();
          await sql`INSERT INTO agent_routines (id, organization_id, user_agent_id, agent_actor_entity_id,
            owner_user_id, name, prompt, cron, timezone, approved_revision, destination_conversation_id)
            VALUES (${id}, ${org}, ${agent}, ${actor}, ${org}, 'Routine',
              ${id === kept ? input.keptPrompt : input.prompt},
              ${input.cron}, 'UTC', 1, ${conversation})`;
          await sql`INSERT INTO agent_sessions (id, organization_id, user_agent_id, agent_actor_entity_id,
            owner_user_id, key, kind, status, destination_conversation_id)
            VALUES (${session}, ${org}, ${agent}, ${actor}, ${org}, ${`routine:${id}`},
              'routine', 'working', ${conversation})`;
          await sql`INSERT INTO agent_turns (organization_id, user_agent_id, agent_actor_entity_id,
            owner_user_id, session_id, folder_key, execution_slot, kind, status)
            VALUES (${org}, ${agent}, ${actor}, ${org}, ${session}, ${`routine:${id}`},
              ${index}, 'main', 'running')`;
          await sql`INSERT INTO agent_work_items (organization_id, user_agent_id, agent_actor_entity_id,
            owner_user_id, session_id, source, source_ref, lane, dedupe_key, available_at, deadline_at)
            VALUES (${org}, ${agent}, ${actor}, ${org}, ${session}, 'routine',
              ${sql.json({ source: "routine", routineId: id, revision: 1 })},
              'background', ${id}, now(), now() + interval '1 day')`;
        }
        preserved = [
          ...(await sql`SELECT to_jsonb(r) AS data FROM agent_routines r WHERE id=${kept}`),
        ];
      },
    });
    expect([...(await sql`SELECT to_jsonb(r) AS data FROM agent_routines r`)]).toEqual(preserved);
    expect(
      await sql`SELECT 1 FROM agent_turns WHERE status='cancelled' AND NOT auto_continue AND finished_at IS NOT NULL`,
    ).toHaveLength(removed.length);
    expect(await sql`SELECT 1 FROM agent_turns WHERE status='running'`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM agent_sessions WHERE status='closed'`).toHaveLength(
      removed.length,
    );
    expect(await sql`SELECT 1 FROM agent_work_items WHERE status='dropped'`).toHaveLength(
      removed.length,
    );
    expect(
      (
        await sql`SELECT source_ref->>'routineId' AS id FROM agent_work_items WHERE status='pending'`
      )[0]!.id,
    ).toBe(kept);
    expect(await sql`SELECT 1 FROM realtime_outbox`).toHaveLength(0);
  });
}

export function checkDependentField(input: {
  after: string;
  org: string;
  name: string;
  type: string;
  domain: string;
}) {
  const { org, after } = input;
  return withMigrationUpgrade(async (sql, upgrade) => {
    const field = crypto.randomUUID();
    const definition = {
      id: field,
      name: input.name,
      type: "record",
      types: [input.type],
      multiple: false,
    };
    const error = await rejection(
      upgrade({
        after,
        run: async () => {
          await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
          await sql`INSERT INTO object_extension_schemas (organization_id, object_key) VALUES (${org}, 'task')`;
          await sql`INSERT INTO object_extension_fields (organization_id, object_key, field_id, owner, definition)
          VALUES (${org}, 'task', ${field}, 'organization', ${sql.json(definition)})`;
        },
      }),
    );
    expect(error).toMatchObject({
      cause: { message: `Cannot remove ${input.domain}: change dependent extension fields first` },
    });
    expect(
      (await sql`SELECT definition FROM object_extension_fields WHERE field_id=${field}`)[0]!
        .definition,
    ).toEqual(definition);
  });
}
