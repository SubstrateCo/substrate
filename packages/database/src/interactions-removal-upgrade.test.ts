import { workspaceSchemaName } from "./core/objects/storage/names";
import { withMigrationUpgrade } from "./testing/database/migration-upgrade";
import { rejection } from "./testing/rejection";
import { expect, test } from "bun:test";

test("Interactions removal deletes only the two approved routines and cancels their work", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "interactions-routine-removal";
    const owner = crypto.randomUUID();
    const actor = crypto.randomUUID();
    const agent = crypto.randomUUID();
    const conversation = crypto.randomUUID();
    const routines = [
      "01a2244b-eed2-7388-a3d7-c0b5fdfadff8",
      "01a2244b-eed3-739b-99d4-90986f151984",
      crypto.randomUUID(),
    ];
    let preserved: object[] = [];
    await upgrade({
      after: "0111_subscription_root_messages_only",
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
              ${index === 2 ? "Daily platform usage review" : "Daily interaction check-in"},
              '0 21 * * *', 'UTC', 1, ${conversation})`;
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
          ...(await sql`SELECT to_jsonb(r) AS data FROM agent_routines r WHERE id=${routines[2]!}`),
        ];
      },
    });
    expect([...(await sql`SELECT to_jsonb(r) AS data FROM agent_routines r`)]).toEqual(preserved);
    expect(
      await sql`SELECT 1 FROM agent_turns WHERE status='cancelled' AND NOT auto_continue AND finished_at IS NOT NULL`,
    ).toHaveLength(2);
    expect(await sql`SELECT 1 FROM agent_turns WHERE status='running'`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM agent_sessions WHERE status='closed'`).toHaveLength(2);
    expect(await sql`SELECT 1 FROM agent_work_items WHERE status='dropped'`).toHaveLength(2);
    expect(
      (
        await sql`SELECT source_ref->>'routineId' AS id FROM agent_work_items WHERE status='pending'`
      )[0]!.id,
    ).toBe(routines[2]);
    expect(await sql`SELECT 1 FROM realtime_outbox`).toHaveLength(0);
  });
}, 60_000);

test("Interactions removal preserves contacts, calendars and messages and drops workspace interaction tables", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "interactions-removal";
    const schema = workspaceSchemaName({ organizationId: org });
    const owner = crypto.randomUUID();
    const actor = crypto.randomUUID();
    const agent = crypto.randomUUID();
    const contact = crypto.randomUUID();
    const company = crypto.randomUUID();
    const interaction = crypto.randomUUID();
    const calendar = crypto.randomUUID();
    const event = crypto.randomUUID();
    const conversation = crypto.randomUUID();
    const message = crypto.randomUUID();
    const watches = Array.from({ length: 4 }, () => crypto.randomUUID());
    const sessions = watches.map(() => crypto.randomUUID());
    const items = watches.map(() => crypto.randomUUID());
    const request = crypto.randomUUID();
    const knowledgeRequest = crypto.randomUUID();
    const idempotentId = crypto.randomUUID();
    let contactsBefore: { data: unknown }[] = [];
    let companiesBefore: { data: unknown }[] = [];
    let eventsBefore: object[] = [];
    await upgrade({
      after: "0111_subscription_root_messages_only",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
        await sql`INSERT INTO "user" (id, name, email) VALUES (${org}, 'Owner', ${`${org}@example.test`})`;
        await sql`INSERT INTO member (id, user_id, organization_id, role) VALUES (${org}, ${org}, ${org}, 'owner')`;
        for (const [id, type, title] of [
          [owner, "actor", "Owner"],
          [actor, "actor", "Agent"],
          [contact, "contact", "Ada Park"],
          [company, "company", "Northwind"],
          [interaction, "contact_interaction", "Intro call"],
          [calendar, "calendar", "Work"],
        ])
          await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
            VALUES (${id!}, ${org}, ${type!}, ${id!}, ${title!})`;
        await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
          VALUES (${event}, ${org}, 'calendar_event', ${calendar}, 'Sync')`;
        await sql`INSERT INTO user_agents (id, user_id, organization_id, name, instructions, harness, avatar_code, disabled_apps)
          VALUES (${agent}, ${org}, ${org}, 'Agent', 'Keep instructions', 'claude', '100000', '["interactions","calendar"]')`;
        await sql`INSERT INTO actors (entity_id, organization_id, type, user_id, user_agent_id)
          VALUES (${owner}, ${org}, 'human', ${org}, NULL), (${actor}, ${org}, 'agent', NULL, ${agent})`;
        await sql.unsafe(
          `INSERT INTO "${schema}".contacts (entity_id, organization_id, notes) VALUES ($1, $2, 'Keep notes')`,
          [contact, org],
        );
        await sql.unsafe(
          `INSERT INTO "${schema}".companies (entity_id, organization_id, entity_type, summary) VALUES ($1, $2, 'company', 'Keep summary')`,
          [company, org],
        );
        await sql.unsafe(
          `INSERT INTO "${schema}".contact_interactions
            (entity_id, organization_id, entity_type, kind, occurred_at, summary, origin, created_by_actor_entity_id)
           VALUES ($1, $2, 'contact_interaction', 'call', now(), 'Remove call', 'manual', $3)`,
          [interaction, org, owner],
        );
        await sql.unsafe(
          `INSERT INTO "${schema}".interaction_participants
            (organization_id, interaction_entity_id, contact_entity_id, role, occurred_at)
           VALUES ($1, $2, $3, 'participant', now())`,
          [org, interaction, contact],
        );
        await sql`INSERT INTO calendars
          (entity_id, organization_id, entity_type, owner_actor_entity_id, owner_user_id, provider,
            provider_calendar_id, sync_window_start, records_interactions, interactions_from)
          VALUES (${calendar}, ${org}, 'calendar', ${owner}, ${org}, 'google', 'primary', now(), true, now())`;
        await sql`INSERT INTO calendar_events
          (entity_id, organization_id, entity_type, calendar_entity_id, provider_event_id, kind,
            status, starts_at, ends_at, sync_generation, interactions_recorded_at)
          VALUES (${event}, ${org}, 'calendar_event', ${calendar}, 'evt-1', 'default',
            'confirmed', now(), now() + interval '1 hour', 1, now())`;
        await sql`INSERT INTO organization_apps (organization_id, app_id, enabled)
          VALUES (${org}, 'interactions', true), (${org}, 'tasks', true)`;
        await sql`INSERT INTO messaging_conversations (id, organization_id, kind, name, created_by)
          VALUES (${conversation}, ${org}, 'group', 'Keep messages', ${org})`;
        await sql`INSERT INTO messaging_messages (id, conversation_id, author_organization_id, author_actor_entity_id, body)
          VALUES (${message}, ${conversation}, ${org}, ${owner}, ${`Logged @[contact_interaction:${interaction}]`})`;
        await sql`INSERT INTO message_entity_references (organization_id, conversation_id, message_id, entity_id, entity_type, purpose, created_by_actor_entity_id)
          VALUES (${org}, ${conversation}, ${message}, ${interaction}, 'contact_interaction', 'mention', ${owner})`;
        await sql`INSERT INTO entity_activity (organization_id, entity_id, entity_type, actor_entity_id, action, related_entity_id)
          VALUES (${org}, ${contact}, 'contact', ${owner}, 'created', NULL),
                 (${org}, ${contact}, 'contact', ${owner}, 'interaction_created', ${interaction})`;
        await sql`INSERT INTO idempotent_requests (organization_id, actor_entity_id, operation, request_id, fingerprint, entity_id)
          VALUES (${org}, ${actor}, 'create_interactions', ${idempotentId}, 'fp', ${interaction})`;
        for (const [index, id] of watches.entries()) {
          await sql`INSERT INTO agent_subscriptions (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            scope, scope_entity_id, entity_types, groups, status, created_by, destination_conversation_id)
            VALUES (${id}, ${org}, ${agent}, ${actor}, ${org},
              ${index === 0 ? "record" : "type"}, ${index === 0 ? interaction : null},
              ${sql.json([[], ["contact_interaction"], ["contact_interaction", "contact"], ["contact"]][index]!)},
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
          VALUES
            (${request}, ${org}, ${agent}, ${actor}, ${org}, 'proposal', 'async', '{}',
              '{"tool":"create_interactions","input":{}}', 'historical-1', 'pending'),
            (${knowledgeRequest}, ${org}, ${agent}, ${actor}, ${org}, 'proposal', 'async', '{}',
              ${sql.json({ tool: "update_companies", input: { updates: [{ recordId: company, changes: { knowledge: {} } }] } })},
              'historical-2', 'pending')`;
        contactsBefore = [
          ...(await sql.unsafe<{ data: unknown }[]>(
            `SELECT to_jsonb(c) AS data FROM "${schema}".contacts c`,
          )),
        ];
        companiesBefore = [
          ...(await sql.unsafe<{ data: unknown }[]>(
            `SELECT to_jsonb(c) AS data FROM "${schema}".companies c`,
          )),
        ];
        eventsBefore = [
          ...(await sql`SELECT entity_id, provider_event_id, status FROM calendar_events WHERE entity_id = ${event}`),
        ];
      },
    });

    for (const name of [
      "public.contact_interactions",
      "public.interaction_participants",
      `${schema}.contact_interactions`,
      `${schema}.interaction_participants`,
    ])
      expect((await sql`SELECT to_regclass(${name}) AS name`)[0]!.name).toBeNull();
    expect([
      ...(await sql.unsafe<{ data: unknown }[]>(
        `SELECT to_jsonb(c) AS data FROM "${schema}".contacts c`,
      )),
    ]).toEqual(contactsBefore);
    expect([
      ...(await sql.unsafe<{ data: unknown }[]>(
        `SELECT to_jsonb(c) AS data FROM "${schema}".companies c`,
      )),
    ]).toEqual(companiesBefore);
    expect([
      ...(await sql`SELECT entity_id, provider_event_id, status FROM calendar_events WHERE entity_id = ${event}`),
    ]).toEqual(eventsBefore);
    expect(
      await sql`SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND (
          (table_name = 'calendars' AND column_name IN ('records_interactions', 'interactions_from'))
          OR (table_name = 'calendar_events' AND column_name = 'interactions_recorded_at'))`,
    ).toHaveLength(0);
    expect(await sql`SELECT 1 FROM entities WHERE entity_id = ${interaction}`).toHaveLength(0);
    expect(
      await sql`SELECT 1 FROM entities WHERE entity_id IN (${contact}, ${company})`,
    ).toHaveLength(2);
    expect((await sql`SELECT body FROM messaging_messages WHERE id=${message}`)[0]!.body).toBe(
      `Logged @[contact_interaction:${interaction}]`,
    );
    expect([...(await sql`SELECT action FROM entity_activity WHERE entity_id=${contact}`)]).toEqual(
      [{ action: "created" }],
    );
    expect(
      await sql`SELECT 1 FROM idempotent_requests WHERE request_id = ${idempotentId}`,
    ).toHaveLength(0);
    expect([...(await sql`SELECT id FROM agent_subscriptions`)]).toEqual([{ id: watches[3] }]);
    expect([...(await sql`SELECT id FROM agent_work_items WHERE status='pending'`)]).toEqual([
      { id: items[3] },
    ]);
    expect(await sql`SELECT 1 FROM agent_work_items WHERE status='dropped'`).toHaveLength(3);
    for (const id of [request, knowledgeRequest])
      expect(
        (await sql`SELECT status, delivered_at FROM agent_requests WHERE id=${id}`)[0],
      ).toMatchObject({ status: "expired", delivered_at: expect.any(Date) });
    expect([...(await sql`SELECT app_id FROM organization_apps`)]).toEqual([{ app_id: "tasks" }]);
    expect(
      (await sql`SELECT disabled_apps FROM user_agents WHERE id=${agent}`)[0]!.disabled_apps,
    ).toEqual(["calendar"]);
    expect(await sql`SELECT 1 FROM realtime_outbox`).toHaveLength(0);
  });
}, 60_000);

test("Interactions removal refuses fields on other domains that depend on interactions without changing them", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "interactions-task-field";
    const field = crypto.randomUUID();
    const definition = {
      id: field,
      name: "Linked interaction",
      type: "record",
      types: ["contact_interaction"],
      multiple: false,
    };
    const error = await rejection(
      upgrade({
        after: "0111_subscription_root_messages_only",
        run: async () => {
          await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
          await sql`INSERT INTO object_extension_schemas (organization_id, object_key) VALUES (${org}, 'task')`;
          await sql`INSERT INTO object_extension_fields (organization_id, object_key, field_id, owner, definition)
          VALUES (${org}, 'task', ${field}, 'organization', ${sql.json(definition)})`;
        },
      }),
    );
    expect(error).toMatchObject({
      cause: { message: "Cannot remove Interactions: change dependent extension fields first" },
    });
    expect(
      (await sql`SELECT definition FROM object_extension_fields WHERE field_id=${field}`)[0]!
        .definition,
    ).toEqual(definition);
  });
}, 60_000);
