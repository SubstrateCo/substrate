import { withMigrationUpgrade } from "./testing/database/migration-upgrade";
import { checkRoutineRemoval, checkDependentField } from "./testing/database/removal-upgrade";
import { expect, test } from "bun:test";

const after = "0099_remove_interfaces";

test(
  "Tables removal deletes only the four approved routines and cancels their work",
  () =>
    checkRoutineRemoval({
      after,
      org: "tables-routine-removal",
      removed: [
        "01a2247a-43d8-7655-b0a9-977cb4521e37",
        "01a270c9-1c92-7115-b5a5-1ac6429f0935",
        "01a28baa-6540-72c1-917d-d9b24ac72e0a",
        "01a29b18-03fc-71ce-9e6f-d59d4839ee13",
      ],
      prompt: "Read the workspace table",
      keptPrompt: "Summarize tasks in Markdown tables",
      cron: "0 9 * * *",
    }),
  60_000,
);

test("Tables removal preserves tasks and messages and retires watches without agent wakes", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "tables-removal";
    const owner = crypto.randomUUID();
    const actor = crypto.randomUUID();
    const agent = crypto.randomUUID();
    const table = crypto.randomUUID();
    const row = crypto.randomUUID();
    const project = crypto.randomUUID();
    const task = crypto.randomUUID();
    const conversation = crypto.randomUUID();
    const message = crypto.randomUUID();
    const watches = Array.from({ length: 4 }, () => crypto.randomUUID());
    const sessions = watches.map(() => crypto.randomUUID());
    const items = watches.map(() => crypto.randomUUID());
    const request = crypto.randomUUID();
    let tasksBefore: object[] = [];
    let projectsBefore: object[] = [];
    await upgrade({
      after,
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
        await sql`INSERT INTO "user" (id, name, email) VALUES (${org}, 'Owner', ${`${org}@example.test`})`;
        await sql`INSERT INTO member (id, user_id, organization_id, role) VALUES (${org}, ${org}, ${org}, 'owner')`;
        for (const [id, type] of [
          [owner, "actor"],
          [actor, "actor"],
          [project, "project"],
          [table, "table"],
        ])
          await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
            VALUES (${id!}, ${org}, ${type!}, ${id!}, 'Keep tasks')`;
        await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
          VALUES (${task}, ${org}, 'task', ${project}, 'Keep task'),
            (${row}, ${org}, 'table_row', ${table}, 'Remove row')`;
        await sql`INSERT INTO user_agents (id, user_id, organization_id, name, instructions, harness, avatar_code, disabled_apps)
          VALUES (${agent}, ${org}, ${org}, 'Agent', 'Keep instructions', 'claude', '100000', '["tables","calendar"]')`;
        await sql`INSERT INTO actors (entity_id, organization_id, type, user_id, user_agent_id)
          VALUES (${owner}, ${org}, 'human', ${org}, NULL), (${actor}, ${org}, 'agent', NULL, ${agent})`;
        await sql`INSERT INTO projects (entity_id, organization_id) VALUES (${project}, ${org})`;
        await sql`INSERT INTO tasks (entity_id, organization_id, project_entity_id)
          VALUES (${task}, ${org}, ${project})`;
        await sql`INSERT INTO data_tables (entity_id, organization_id) VALUES (${table}, ${org})`;
        await sql`INSERT INTO table_rows (entity_id, organization_id, table_entity_id)
          VALUES (${row}, ${org}, ${table})`;
        await sql`INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
          VALUES (${org}, ${table}, ${owner}, 'owner'), (${org}, ${project}, ${owner}, 'owner')`;
        await sql`INSERT INTO organization_apps (organization_id, app_id, enabled)
          VALUES (${org}, 'tables', true), (${org}, 'tasks', true)`;
        await sql`INSERT INTO messaging_conversations (id, organization_id, kind, name, created_by)
          VALUES (${conversation}, ${org}, 'group', 'Keep messages', ${org})`;
        await sql`INSERT INTO messaging_messages (id, conversation_id, author_organization_id, author_actor_entity_id, body)
          VALUES (${message}, ${conversation}, ${org}, ${owner}, ${`Saved @[table_row:${row}]`})`;
        await sql`INSERT INTO message_entity_references (organization_id, conversation_id, message_id, entity_id, entity_type, purpose, created_by_actor_entity_id)
          VALUES (${org}, ${conversation}, ${message}, ${row}, 'table_row', 'mention', ${owner})`;
        for (const [index, id] of watches.entries()) {
          await sql`INSERT INTO agent_subscriptions (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            scope, scope_entity_id, entity_types, groups, status, created_by, destination_conversation_id)
            VALUES (${id}, ${org}, ${agent}, ${actor}, ${org},
              ${index === 0 ? "record" : "type"}, ${index === 0 ? table : null},
              ${sql.json([[], ["table_row"], ["table", "task"], ["task"]][index]!)},
              '["content"]', 'active', 'owner', ${conversation})`;
          await sql`INSERT INTO agent_sessions (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id, key, kind, destination_conversation_id)
            VALUES (${sessions[index]!}, ${org}, ${agent}, ${actor}, ${org}, ${`subscription:${id}`}, 'subscription', ${conversation})`;
          await sql`INSERT INTO agent_work_items (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            session_id, source, source_ref, lane, dedupe_key, available_at, deadline_at)
            VALUES (${items[index]!}, ${org}, ${agent}, ${actor}, ${org}, ${sessions[index]!}, 'subscription_event',
              ${sql.json({ source: "subscription_event", subscriptionId: id, activityIds: [], messageIds: [], more: 0 })},
              'background', ${id}, now(), now() + interval '1 day')`;
        }
        await sql`INSERT INTO agent_requests (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
          kind, mode, payload, proposed_action, action_hash, status)
          VALUES (${request}, ${org}, ${agent}, ${actor}, ${org}, 'proposal', 'async', '{}',
            '{"tool":"create_table","input":{}}', 'historical', 'pending')`;
        tasksBefore = [...(await sql`SELECT to_jsonb(t) AS data FROM tasks t`)];
        projectsBefore = [...(await sql`SELECT to_jsonb(p) AS data FROM projects p`)];
      },
    });
    for (const name of [
      "data_tables",
      "table_columns",
      "table_rows",
      "table_row_actors",
      "table_row_references",
    ])
      expect((await sql`SELECT to_regclass(${name}) AS name`)[0]!.name).toBeNull();
    expect([...(await sql`SELECT to_jsonb(t) AS data FROM tasks t`)]).toEqual(tasksBefore);
    expect([...(await sql`SELECT to_jsonb(p) AS data FROM projects p`)]).toEqual(projectsBefore);
    expect(await sql`SELECT 1 FROM entities WHERE entity_id IN (${table}, ${row})`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM entities WHERE entity_id IN (${project}, ${task})`).toHaveLength(
      2,
    );
    expect((await sql`SELECT body FROM messaging_messages WHERE id=${message}`)[0]!.body).toBe(
      `Saved @[table_row:${row}]`,
    );
    expect([...(await sql`SELECT id FROM agent_subscriptions`)]).toEqual([{ id: watches[3] }]);
    expect([...(await sql`SELECT id FROM agent_work_items WHERE status='pending'`)]).toEqual([
      { id: items[3] },
    ]);
    expect(await sql`SELECT 1 FROM agent_work_items WHERE status='dropped'`).toHaveLength(3);
    expect(
      (await sql`SELECT status, delivered_at FROM agent_requests WHERE id=${request}`)[0],
    ).toMatchObject({
      status: "expired",
      delivered_at: expect.any(Date),
    });
    expect([...(await sql`SELECT app_id FROM organization_apps`)]).toEqual([{ app_id: "tasks" }]);
    expect(
      (await sql`SELECT disabled_apps FROM user_agents WHERE id=${agent}`)[0]!.disabled_apps,
    ).toEqual(["calendar"]);
    expect(await sql`SELECT 1 FROM realtime_outbox`).toHaveLength(0);
  }, "0100_remove_tables");
}, 60_000);

test(
  "Tables removal refuses task fields that depend on table data without changing them",
  () =>
    checkDependentField({
      after,
      org: "tables-task-field",
      name: "Linked row",
      type: "table_row",
      domain: "Tables",
    }),
  60_000,
);
