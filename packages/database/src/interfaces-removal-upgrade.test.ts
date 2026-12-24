import { withMigrationUpgrade } from "./testing/database/migration-upgrade";
import { rejection } from "./testing/rejection";
import { expect, test } from "bun:test";

test("Interfaces removal deletes watches and queued deliveries without waking agents or deleting other records", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "interfaces-removal";
    const owner = crypto.randomUUID();
    const actor = crypto.randomUUID();
    const agent = crypto.randomUUID();
    const panel = crypto.randomUUID();
    const project = crypto.randomUUID();
    const destination = crypto.randomUUID();
    const message = crypto.randomUUID();
    const activity = crypto.randomUUID();
    const taskActivity = crypto.randomUUID();
    const watchIds = Array.from({ length: 4 }, () => crypto.randomUUID());
    const sessionIds = watchIds.map(() => crypto.randomUUID());
    const itemIds = watchIds.map(() => crypto.randomUUID());
    const turn = crypto.randomUUID();
    const request = crypto.randomUUID();
    const decided = crypto.randomUUID();
    const keepRequest = crypto.randomUUID();
    const externalAgent = crypto.randomUUID();
    const externalActor = crypto.randomUUID();
    const externalWatch = crypto.randomUUID();
    const externalItem = crypto.randomUUID();
    const keptExternalItem = crypto.randomUUID();
    const wakeChannel = crypto.randomUUID();
    await upgrade({
      after: "0098_breezy_skreet",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
        await sql`INSERT INTO "user" (id, name, email) VALUES (${org}, 'Owner', ${`${org}@example.test`})`;
        await sql`INSERT INTO member (id, user_id, organization_id, role) VALUES (${org}, ${org}, ${org}, 'owner')`;
        for (const [id, type] of [
          [owner, "actor"],
          [actor, "actor"],
          [panel, "interface"],
          [project, "project"],
        ])
          await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
            VALUES (${id!}, ${org}, ${type!}, ${id!}, 'Keep other records')`;
        await sql`INSERT INTO user_agents (id, user_id, organization_id, name, instructions, harness, avatar_code, disabled_apps)
          VALUES (${agent}, ${org}, ${org}, 'Agent', 'Keep instructions', 'claude', '100000', '["interfaces","tables"]')`;
        await sql`INSERT INTO actors (entity_id, organization_id, type, user_id, user_agent_id)
          VALUES (${owner}, ${org}, 'human', ${org}, NULL), (${actor}, ${org}, 'agent', NULL, ${agent})`;
        await sql`INSERT INTO organization_apps (organization_id, app_id, enabled)
          VALUES (${org}, 'interfaces', true), (${org}, 'tasks', true)`;
        await sql`INSERT INTO projects (entity_id, organization_id) VALUES (${project}, ${org})`;
        await sql`INSERT INTO interfaces (entity_id, organization_id) VALUES (${panel}, ${org})`;
        await sql`INSERT INTO interface_versions (organization_id, interface_entity_id, version, definition, actor_entity_id)
          VALUES (${org}, ${panel}, 1, '{"spec":{"root":"text","elements":{}}}', ${owner})`;
        await sql`INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
          VALUES (${org}, ${panel}, ${owner}, 'owner'), (${org}, ${project}, ${owner}, 'owner')`;
        await sql`INSERT INTO messaging_conversations (id, organization_id, kind, name, created_by)
          VALUES (${destination}, ${org}, 'group', 'Keep messages', ${org})`;
        await sql`INSERT INTO messaging_messages (id, conversation_id, author_organization_id, author_actor_entity_id, body)
          VALUES (${message}, ${destination}, ${org}, ${owner}, ${`Saved @[interface:${panel}]`})`;
        await sql`INSERT INTO message_entity_references (organization_id, conversation_id, message_id, entity_id, entity_type, purpose, created_by_actor_entity_id)
          VALUES (${org}, ${destination}, ${message}, ${panel}, 'interface', 'mention', ${owner})`;
        await sql`INSERT INTO entity_activity (id, organization_id, entity_id, entity_type, actor_entity_id, action)
          VALUES (${activity}, ${org}, ${panel}, 'interface', ${owner}, 'created'),
            (${taskActivity}, ${org}, ${project}, 'project', ${owner}, 'created')`;
        await sql`INSERT INTO entity_activity (organization_id, entity_id, entity_type, actor_entity_id, action, related_entity_id)
          VALUES (${org}, ${project}, 'project', ${owner}, 'created', ${panel})`;
        await sql`INSERT INTO entity_links (organization_id, source_entity_id, target_entity_id, relation_type, created_by_actor_entity_id)
          VALUES (${org}, ${panel < project ? panel : project}, ${panel < project ? project : panel}, 'related_to', ${owner})`;
        await sql`INSERT INTO notifications (organization_id, recipient_actor_entity_id, kind, event_key, entity_id)
          VALUES (${org}, ${owner}, 'access_granted', 'interface-share', ${panel})`;
        await sql`INSERT INTO idempotent_requests (organization_id, actor_entity_id, operation, request_id, fingerprint, entity_id)
          VALUES (${org}, ${owner}, 'create_interface', ${crypto.randomUUID()}, 'old', ${panel}),
            (${org}, ${owner}, 'create_projects', ${crypto.randomUUID()}, 'keep', ${project})`;
        await sql`INSERT INTO record_sidebar_scopes (organization_id, actor_entity_id, entity_type)
          VALUES (${org}, ${owner}, 'interface'), (${org}, ${owner}, 'project')`;
        for (const [index, id] of watchIds.entries()) {
          await sql`INSERT INTO agent_subscriptions (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            scope, scope_entity_id, entity_types, groups, status, created_by, destination_conversation_id)
            VALUES (${id}, ${org}, ${agent}, ${actor}, ${org},
              ${index === 0 ? "record" : "type"}, ${index === 0 ? panel : null},
              ${sql.json([[], ["interface"], ["interface", "task"], ["task"]][index]!)},
              '["content"]', 'active', 'owner', ${destination})`;
          await sql`INSERT INTO agent_sessions (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            key, kind, destination_conversation_id)
            VALUES (${sessionIds[index]!}, ${org}, ${agent}, ${actor}, ${org},
              ${`subscription:${id}`}, 'subscription', ${destination})`;
          await sql`INSERT INTO agent_work_items (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
            session_id, source, source_ref, lane, dedupe_key, available_at, deadline_at)
            VALUES (${itemIds[index]!}, ${org}, ${agent}, ${actor}, ${org}, ${sessionIds[index]!},
              'subscription_event', ${sql.json({
                source: "subscription_event",
                subscriptionId: id,
                activityIds: [index === 3 ? taskActivity : activity],
                messageIds: [],
                more: 0,
              })},
              'background', ${id}, now(), now() + interval '1 day')`;
        }
        await sql`INSERT INTO agent_object_bindings (subscription_id, organization_id, revision, subscription_revision, definition_id, fields, conditions)
          VALUES (${watchIds[1]!}, ${org}, 1, 1, 'interface', '[{"key":"description"}]', '[]')`;
        await sql`INSERT INTO agent_turns (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
          session_id, folder_key, kind, status)
          VALUES (${turn}, ${org}, ${agent}, ${actor}, ${org}, ${sessionIds[0]!}, 'watch', 'main', 'running')`;
        for (const [id, tool, status] of [
          [request, "create_interface", "pending"],
          [decided, "create_interface", "declined"],
          [keepRequest, "create_tasks", "pending"],
        ])
          await sql`INSERT INTO agent_requests (id, organization_id, user_agent_id, agent_actor_entity_id,
            owner_user_id, kind, mode, payload, proposed_action, action_hash, status)
            VALUES (${id!}, ${org}, ${agent}, ${actor}, ${org}, 'proposal', 'async', '{}',
              ${sql.json({ tool, input: {} })}, 'historical', ${status!})`;
        await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
          VALUES (${externalActor}, ${org}, 'actor', ${externalActor})`;
        await sql`INSERT INTO user_agents (id, kind, provider, user_id, organization_id, name, instructions, avatar_code)
          VALUES (${externalAgent}, 'external', 'claude', ${org}, ${org}, 'External assistant', '', '100001')`;
        await sql`INSERT INTO actors (entity_id, organization_id, type, user_agent_id)
          VALUES (${externalActor}, ${org}, 'agent', ${externalAgent})`;
        await sql`INSERT INTO agent_subscriptions (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
          scope, scope_entity_id, groups, status, created_by, item_sequence)
          VALUES (${externalWatch}, ${org}, ${externalAgent}, ${externalActor}, ${org},
            'record', ${panel}, '["content"]', 'active', 'owner', 1)`;
        await sql`INSERT INTO external_inbox_items (id, organization_id, assistant_id, reason, source_ref, dedupe_key)
          VALUES (${externalItem}, ${org}, ${externalAgent}, 'subscription',
            ${sql.json({ subscriptionId: externalWatch, entityId: panel, activityIds: [activity] })}, 'retired-watch'),
            (${keptExternalItem}, ${org}, ${externalAgent}, 'message',
            ${sql.json({ messageId: message, conversationId: destination })}, 'keep-message')`;
        await sql`INSERT INTO external_wake_channels (id, assistant_id, kind, url, secret_ciphertext)
          VALUES (${wakeChannel}, ${externalAgent}, 'webhook', 'https://example.test/wake', 'test-only')`;
        await sql`INSERT INTO external_wake_deliveries (channel_id, item_id)
          VALUES (${wakeChannel}, ${externalItem}), (${wakeChannel}, ${keptExternalItem})`;
      },
    });

    expect((await sql`SELECT to_regclass('interfaces') AS name`)[0]!.name).toBeNull();
    expect((await sql`SELECT to_regclass('interface_versions') AS name`)[0]!.name).toBeNull();
    expect(
      await sql`SELECT 1 FROM pg_enum WHERE enumtypid='entity_type'::regtype AND enumlabel='interface'`,
    ).toHaveLength(0);
    expect(await sql`SELECT 1 FROM entities WHERE entity_id=${panel}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM projects WHERE entity_id=${project}`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM entity_grants WHERE entity_id=${project}`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM entity_links`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM message_entity_references`).toHaveLength(0);
    expect((await sql`SELECT body FROM messaging_messages WHERE id=${message}`)[0]!.body).toBe(
      `Saved @[interface:${panel}]`,
    );
    expect(await sql`SELECT 1 FROM notifications`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM entity_activity WHERE related_entity_id=${panel}`).toHaveLength(
      0,
    );
    expect(await sql`SELECT 1 FROM entity_activity WHERE entity_id=${project}`).toHaveLength(2);
    expect([...(await sql`SELECT operation FROM idempotent_requests`)]).toEqual([
      { operation: "create_projects" },
    ]);
    expect([...(await sql`SELECT entity_type FROM record_sidebar_scopes`)]).toEqual([
      { entity_type: "project" },
    ]);
    expect([...(await sql`SELECT app_id FROM organization_apps`)]).toEqual([{ app_id: "tasks" }]);
    expect(
      (await sql`SELECT disabled_apps, instructions FROM user_agents WHERE id=${agent}`)[0],
    ).toEqual({
      disabled_apps: ["tables"],
      instructions: "Keep instructions",
    });
    expect([...(await sql`SELECT id, entity_types FROM agent_subscriptions`)]).toEqual([
      { id: watchIds[3], entity_types: ["task"] },
    ]);
    expect(await sql`SELECT 1 FROM agent_object_bindings`).toHaveLength(0);
    expect(
      (
        await sql`SELECT state, revision, handled_at FROM external_inbox_items WHERE id=${externalItem}`
      )[0],
    ).toMatchObject({
      state: "handled",
      revision: 2,
      handled_at: expect.any(Date),
    });
    expect(
      (await sql`SELECT state, revision FROM external_inbox_items WHERE id=${keptExternalItem}`)[0],
    ).toEqual({
      state: "unhandled",
      revision: 1,
    });
    expect([...(await sql`SELECT item_id FROM external_wake_deliveries`)]).toEqual([
      { item_id: keptExternalItem },
    ]);
    expect([...(await sql`SELECT id FROM agent_work_items WHERE status='pending'`)]).toEqual([
      { id: itemIds[3] },
    ]);
    expect(await sql`SELECT 1 FROM agent_work_items WHERE status='dropped'`).toHaveLength(3);
    expect((await sql`SELECT status, auto_continue FROM agent_turns WHERE id=${turn}`)[0]).toEqual({
      status: "cancelled",
      auto_continue: false,
    });
    expect(
      (await sql`SELECT status, delivered_at FROM agent_requests WHERE id=${request}`)[0],
    ).toMatchObject({
      status: "expired",
      delivered_at: expect.any(Date),
    });
    expect((await sql`SELECT status FROM agent_requests WHERE id=${decided}`)[0]!.status).toBe(
      "declined",
    );
    expect((await sql`SELECT status FROM agent_requests WHERE id=${keepRequest}`)[0]!.status).toBe(
      "pending",
    );
    expect(await sql`SELECT 1 FROM agent_work_items`).toHaveLength(4);
    expect(await sql`SELECT 1 FROM entity_activity`).toHaveLength(2);
    expect(await sql`SELECT 1 FROM realtime_outbox`).toHaveLength(0);
  }, "0099_remove_interfaces");
}, 60_000);

test.each(["table", "extension"] as const)(
  "Interfaces removal refuses a dependent %s field without broadening it or deleting data",
  async (kind) => {
    await withMigrationUpgrade(async (sql, upgrade) => {
      const org = "interfaces-dependent-field";
      const panel = crypto.randomUUID();
      const table = crypto.randomUUID();
      const field = crypto.randomUUID();
      const definition = {
        id: field,
        name: "Linked interface",
        type: "record",
        multiple: false,
        ...(kind === "table"
          ? { types: ["interface", "task"] }
          : { reference: { target: { type: "entities", types: ["interface"] } } }),
      };
      const error = await rejection(
        upgrade({
          after: "0098_breezy_skreet",
          run: async () => {
            await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
            for (const [id, type] of [
              [panel, "interface"],
              [table, "table"],
            ])
              await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id)
                VALUES (${id!}, ${org}, ${type!}, ${id!})`;
            await sql`INSERT INTO interfaces (entity_id, organization_id) VALUES (${panel}, ${org})`;
            await sql`INSERT INTO organization_apps (organization_id, app_id, enabled) VALUES (${org}, 'interfaces', true)`;
            if (kind === "table") {
              await sql`INSERT INTO data_tables (entity_id, organization_id) VALUES (${table}, ${org})`;
              await sql`INSERT INTO table_columns (id, organization_id, table_entity_id, position, definition)
                VALUES (${field}, ${org}, ${table}, 0, ${sql.json(definition)})`;
            } else {
              await sql`INSERT INTO object_extension_schemas (organization_id, object_key) VALUES (${org}, 'task')`;
              await sql`INSERT INTO object_extension_fields (organization_id, object_key, field_id, owner, definition)
                VALUES (${org}, 'task', ${field}, 'organization', ${sql.json(definition)})`;
            }
          },
        }),
      );
      expect(error).toMatchObject({
        cause: {
          message:
            "Cannot remove Interfaces: change record fields that allow interface references first",
        },
      });
      expect(await sql`SELECT 1 FROM interfaces WHERE entity_id=${panel}`).toHaveLength(1);
      expect(await sql`SELECT 1 FROM entities WHERE entity_id=${panel}`).toHaveLength(1);
      expect(
        await sql`SELECT 1 FROM organization_apps WHERE app_id='interfaces' AND enabled`,
      ).toHaveLength(1);
      const fields =
        kind === "table"
          ? await sql`SELECT definition FROM table_columns WHERE id=${field}`
          : await sql`SELECT definition FROM object_extension_fields WHERE field_id=${field}`;
      expect(fields[0]!.definition).toEqual(definition);
    }, "0099_remove_interfaces");
  },
  60_000,
);
