import type { ActivityAction, ActivityField, EventGroup } from "@substrate/contracts/activity";

import { createDatabase } from "../../../client";
import { commit } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import {
  agentSubscriptions,
  agentWorkItems,
  entityActivity,
  externalInboxItems,
  workspaceTasks,
} from "../../../schema";
import { testDatabaseURL } from "../../../testing/database/environment";
import { withMigrationUpgrade } from "../../../testing/database/migration-upgrade";
import { recordActivities } from "../../activity/activity";
import { copyWorkspaceTables } from "../../workspace-schema/copy";
import { matchActivities } from "./events/activity-match";
import { subscriptionEventBodies } from "./events/delivery";
import { subscriptionReceipt } from "./events/event-receipts";
import { admitSubscriptionMatches } from "./events/match";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

test("pre-0089 saved filters, pauses, pending delivery and receipts retain their behavior", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "subscription-continuity";
    const owner = crypto.randomUUID();
    const actor = crypto.randomUUID();
    const agent = crypto.randomUUID();
    const project = crypto.randomUUID();
    const task = crypto.randomUUID();
    const completionTask = crypto.randomUUID();
    const destination = crypto.randomUUID();
    const oldActivity = crypto.randomUUID();
    const pending = crypto.randomUUID();
    const session = crypto.randomUUID();
    const externalAgent = crypto.randomUUID();
    const externalActor = crypto.randomUUID();
    const externalSubscription = crypto.randomUUID();
    const existingInboxItem = crypto.randomUUID();
    const rules: {
      id: string;
      scope: "record" | "container" | "type";
      groups: EventGroup[];
      fields: ActivityField[];
      pause: "owner" | "agent" | "quiet" | null;
      status: string | null;
    }[] = [
      {
        id: crypto.randomUUID(),
        scope: "record",
        groups: ["content"],
        fields: ["title"],
        pause: null,
        status: null,
      },
      {
        id: crypto.randomUUID(),
        scope: "container",
        groups: ["related"],
        fields: [],
        pause: null,
        status: null,
      },
      ...(["lifecycle", "responsibility", "progress", "content", "related"] as const).map(
        (group) => ({
          id: crypto.randomUUID(),
          scope: "type" as const,
          groups: [group],
          fields: [],
          pause: null,
          status: null,
        }),
      ),
      {
        id: crypto.randomUUID(),
        scope: "type",
        groups: ["progress"],
        fields: [],
        pause: null,
        status: "completed",
      },
      ...(["owner", "agent", "quiet"] as const).map((pause) => ({
        id: crypto.randomUUID(),
        scope: "type" as const,
        groups: ["content" as const],
        fields: [],
        pause,
        status: null,
      })),
    ];
    const url = testDatabaseURL();
    const [database] = await sql`SELECT current_database() AS name`;
    url.pathname = `/${database!.name}`;
    const connection = createDatabase({ connectionString: url.href, maxConnections: 1 });
    try {
      const originalRules = {
        after: "0088_external_assistants",
        run: async () => {
          await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
          await sql`INSERT INTO "user" (id, name, email) VALUES (${org}, 'Existing owner', ${`${org}@example.test`})`;
          await sql`INSERT INTO member (id, user_id, organization_id, role) VALUES (${org}, ${org}, ${org}, 'owner')`;
          await sql`INSERT INTO organization_apps (organization_id, app_id, enabled) VALUES (${org}, 'tasks', true)`;
          for (const [id, type, container] of [
            [owner, "actor", owner],
            [actor, "actor", actor],
            [externalActor, "actor", externalActor],
            [project, "project", project],
            [task, "task", project],
            [completionTask, "task", project],
          ])
            await sql`INSERT INTO entities (entity_id, organization_id, entity_type, access_entity_id, title)
              VALUES (${id!}, ${org}, ${type!}, ${container!}, 'Existing record')`;
          await sql`INSERT INTO user_agents (id, user_id, organization_id, name, instructions, harness, avatar_code)
            VALUES (${agent}, ${org}, ${org}, 'Existing agent', 'Keep these instructions', 'claude', '100000')`;
          await sql`INSERT INTO user_agents
            (id, kind, provider, user_id, organization_id, name, instructions, avatar_code)
            VALUES (${externalAgent}, 'external', 'claude', ${org}, ${org},
              'Existing external agent', 'Keep external instructions', '100001')`;
          await sql`INSERT INTO actors (entity_id, organization_id, type, user_id, user_agent_id)
            VALUES (${owner}, ${org}, 'human', ${org}, NULL), (${actor}, ${org}, 'agent', NULL, ${agent}),
              (${externalActor}, ${org}, 'agent', NULL, ${externalAgent})`;
          await sql`INSERT INTO projects (entity_id, organization_id) VALUES (${project}, ${org})`;
          await sql`INSERT INTO tasks (entity_id, organization_id, project_entity_id)
            VALUES (${task}, ${org}, ${project}), (${completionTask}, ${org}, ${project})`;
          await sql`INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
            VALUES (${org}, ${project}, ${owner}, 'owner')`;
          await sql`INSERT INTO messaging_conversations (id, organization_id, kind, name, created_by)
            VALUES (${destination}, ${org}, 'group', 'Existing destination', ${org})`;
          await sql`INSERT INTO messaging_participants
            (conversation_id, organization_id, actor_entity_id, actor_type, consented_at)
            VALUES (${destination}, ${org}, ${owner}, 'human', now()), (${destination}, ${org}, ${actor}, 'agent', now())`;
          for (const rule of rules)
            await sql`INSERT INTO agent_subscriptions
              (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
               scope, scope_entity_id, entity_types, groups, changed_fields, task_status,
               status, pause_reason, paused_at, created_by, instructions, destination_conversation_id, revision)
              VALUES (${rule.id}, ${org}, ${agent}, ${actor}, ${org}, ${rule.scope},
                ${{ record: task, container: project, type: null }[rule.scope]},
                ${sql.json(rule.scope === "type" ? ["task"] : [])}, ${sql.json(rule.groups)},
                ${sql.json(rule.fields)}, ${rule.status}, ${rule.pause ? "paused" : "active"},
                ${rule.pause}, ${rule.pause ? "2026-10-01T00:00:00Z" : null}, 'owner',
                ${`Keep the original rule ${rule.id}`}, ${destination}, 7)`;
          await sql`INSERT INTO agent_subscriptions
            (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
             scope, scope_entity_id, groups, changed_fields, status, created_by,
             instructions, item_sequence, revision)
            VALUES (${externalSubscription}, ${org}, ${externalAgent}, ${externalActor}, ${org},
              'record', ${task}, '["content"]', '["title"]', 'active', 'agent',
              'Keep external watch', 1, 4)`;
          await sql`INSERT INTO entity_activity (id, organization_id, entity_id, entity_type, actor_entity_id, action)
            VALUES (${oldActivity}, ${org}, ${task}, 'task', ${owner}, 'title_changed')`;
          await sql`INSERT INTO external_inbox_items
            (id, organization_id, assistant_id, reason, source_ref, dedupe_key)
            VALUES (${existingInboxItem}, ${org}, ${externalAgent}, 'subscription',
              ${sql.json({ subscriptionId: externalSubscription, entityId: task, activityIds: [oldActivity] })},
              ${`subscription:${externalSubscription}:1`})`;
          await sql`INSERT INTO agent_sessions
            (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
             key, kind, destination_conversation_id, source_revision)
            VALUES (${session}, ${org}, ${agent}, ${actor}, ${org},
              ${`subscription:${rules[0]!.id}`}, 'subscription', ${destination}, 7)`;
          const ref = {
            source: "subscription_event",
            subscriptionId: rules[0]!.id,
            revision: 7,
            activityIds: [oldActivity],
            messageIds: [],
            more: 0,
          };
          await sql`INSERT INTO agent_work_items
            (id, organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
             session_id, source, source_ref, lane, dedupe_key, available_at, deadline_at)
            VALUES (${pending}, ${org}, ${agent}, ${actor}, ${org}, ${session},
              'subscription_event', ${sql.json(ref)}, 'background', 'existing-pending-delivery', now(), now())`;
          const receipt = subscriptionReceipt(
            {
              id: rules[0]!.id,
              scope: "record",
              organizationId: org,
              agentActorEntityId: actor,
            },
            {
              activityId: oldActivity,
              entityId: task,
            },
          );
          await sql`INSERT INTO idempotent_requests
            (organization_id, actor_entity_id, operation, request_id, fingerprint)
            VALUES (${org}, ${actor}, ${receipt.operation}, ${receipt.requestId}, ${receipt.fingerprint})`;
          const externalReceipt = subscriptionReceipt(
            {
              id: externalSubscription,
              scope: "record",
              organizationId: org,
              agentActorEntityId: externalActor,
            },
            {
              activityId: oldActivity,
              entityId: task,
            },
          );
          await sql`INSERT INTO idempotent_requests
            (organization_id, actor_entity_id, operation, request_id, fingerprint)
            VALUES (${org}, ${externalActor}, ${externalReceipt.operation},
              ${externalReceipt.requestId}, ${externalReceipt.fingerprint})`;
        },
      };
      await upgrade(originalRules, {
        after: "0112_remove_interactions",
        run: async () => {
          await sql`INSERT INTO agent_subscriptions
            (organization_id, user_agent_id, agent_actor_entity_id, owner_user_id,
             scope, scope_entity_id, scope_conversation_id, groups, root_messages_only,
             stop_on_completion, status, created_by, destination_conversation_id)
            VALUES (${org}, ${agent}, ${actor}, ${org}, 'record', ${completionTask}, null,
              '["progress"]', false, true, 'active', 'owner', ${destination}),
              (${org}, ${agent}, ${actor}, ${org}, 'conversation', null, ${destination},
              '["comments"]', true, false, 'active', 'owner', ${destination})`;
        },
      });

      // Before the one-time copy, the public task must not authorize work or appear in Focus.
      const [pendingTask] =
        await sql`SELECT public.workspace_task_status(${org}, ${task}) AS status`;
      expect(pendingTask!.status).toBeNull();
      expect(
        await sql`SELECT * FROM public.workspace_due_tasks(${org}, ${actor}, current_date)`,
      ).toHaveLength(0);
      await copyWorkspaceTables(connection.db, org);
      const subscriptions = await connection.db.select().from(agentSubscriptions);
      expect(subscriptions.find((row) => row.scopeEntityId === completionTask)).toMatchObject({
        mode: "completion_watch",
        filter: { groups: ["progress"], rootMessagesOnly: false },
      });
      expect(subscriptions.find((row) => row.scopeConversationId === destination)).toMatchObject({
        mode: "observation",
        filter: { groups: ["comments"], rootMessagesOnly: true },
      });
      const [oldItem] = await connection.db
        .select()
        .from(agentWorkItems)
        .where(eq(agentWorkItems.id, pending));
      const bodies = await subscriptionEventBodies(connection.db, [oldItem!]);
      const body = bodies.get(pending);
      expect(body).toContain(`task ${task}: Title changed`);
      expect(body).toContain("Keep the original rule");
      await commit(connection.db, (db) =>
        admitSubscriptionMatches(db, org, [
          {
            subscription: subscriptions.find((row) => row.id === rules[0]!.id)!,
            events: [{ activityId: oldActivity, entityId: task }],
          },
        ]),
      );
      expect(await connection.db.select().from(agentWorkItems)).toEqual([oldItem!]);
      const inboxBefore = await connection.db.select().from(externalInboxItems);
      await commit(connection.db, (db) =>
        admitSubscriptionMatches(db, org, [
          {
            subscription: subscriptions.find((row) => row.id === externalSubscription)!,
            events: [{ activityId: oldActivity, entityId: task }],
          },
        ]),
      );
      expect(await connection.db.select().from(externalInboxItems)).toEqual(inboxBefore);

      const inputs: { action: ActivityAction; changedFields?: ActivityField[] }[] = [
        { action: "created" },
        { action: "archived" },
        { action: "restored" },
        { action: "assignee_changed" },
        { action: "status_changed" },
        { action: "title_changed" },
        { action: "description_changed" },
        { action: "updated", changedFields: ["title"] },
        { action: "updated", changedFields: ["labelIds"] },
        { action: "context_linked" },
        { action: "shared" },
      ];
      const { result: written } = await commit(connection.db, (db) =>
        recordActivities(
          new RepositoryContext(db, { organizationId: org, actorEntityId: owner, userId: org }),
          inputs.map((input) => ({ ...input, entityId: task })),
        ),
      );
      const expected = [[5, 7], [9], [0, 1, 2], [3], [4], [5, 6, 7], [9], [], [], [], []];
      const items = await connection.db.select().from(agentWorkItems);
      const inbox = await connection.db.select().from(externalInboxItems);
      expect(inbox).toHaveLength(1);
      expect(inbox[0]).toMatchObject({
        id: existingInboxItem,
        state: "unhandled",
        sourceRef: {
          subscriptionId: externalSubscription,
          entityId: task,
          activityIds: [oldActivity, written[5]!.id, written[7]!.id],
        },
      });
      for (const [index, rule] of rules.entries()) {
        const refs = items.flatMap((item) =>
          item.sourceRef.source === "subscription_event" &&
          item.sourceRef.subscriptionId === rule.id
            ? item.sourceRef.activityIds.filter((id) => id !== oldActivity)
            : [],
        );
        expect(refs.sort()).toEqual(expected[index]!.map((i) => written[i]!.id).sort());
      }
      const replay = await connection.db
        .select()
        .from(entityActivity)
        .where(
          inArray(
            entityActivity.id,
            written.map(({ id }) => id),
          ),
        );
      await commit(connection.db, (db) =>
        matchActivities(
          db,
          org,
          owner,
          replay.map((event) => ({
            ...event,
            accessEntityId: project,
            responsibleActorEntityId: null,
            responsibleAgent: null,
            subscribed: true,
            taskStatus: "not_started",
          })),
          new Set(),
        ),
      );
      expect(await connection.db.select().from(agentWorkItems)).toEqual(items);
      expect(await connection.db.select().from(externalInboxItems)).toEqual(inbox);
      const after = await connection.db.select().from(agentSubscriptions);
      for (const rule of rules.filter((rule) => rule.pause))
        expect(after.find((row) => row.id === rule.id)).toMatchObject({
          status: "paused",
          pauseReason: rule.pause,
          revision: 7,
          eventsMatched: 0,
          pausedAt: new Date("2026-10-01T00:00:00Z"),
        });
      // A saved status condition uses the current task status, not merely the action name.
      const tasks = workspaceTasks(org);
      await connection.db
        .update(tasks)
        .set({ status: "completed" })
        .where(eq(tasks.entityId, task));
      const { result: completed } = await commit(connection.db, (db) =>
        recordActivities(
          new RepositoryContext(db, { organizationId: org, actorEntityId: owner, userId: org }),
          [{ entityId: task, action: "status_changed" }],
        ),
      );
      const statusRule = rules[7]!;
      const completedItems = await connection.db.select().from(agentWorkItems);
      expect(
        completedItems.flatMap((item) =>
          item.sourceRef.source === "subscription_event" &&
          item.sourceRef.subscriptionId === statusRule.id
            ? item.sourceRef.activityIds
            : [],
        ),
      ).toEqual([completed[0]!.id]);
    } finally {
      await connection.close();
    }
  });
}, 60_000);
