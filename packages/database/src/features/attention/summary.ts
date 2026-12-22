import type { AttentionSummary } from "@substrate/contracts/attention";
import { contextEntityTypes } from "@substrate/contracts/context/input";
import type { RealtimeDomain } from "@substrate/contracts/realtime";

import { activeActorCondition } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { connectionInvitations } from "../../core/connections/schema";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { invitation, organization } from "../../core/organizations/schema";
import { pendingWorkspaceInvitations } from "../../core/organizations/user-invitations";
import { workspacesDisabledEntityTypesQuery } from "../../core/permissions/app-visibility";
import {
  activeHumanWorkspacesQuery,
  precomputedEntityReadable,
  precomputedJoinedEntityReadable,
  type PrecomputedAccessColumns,
} from "../../core/permissions/visibility";
import {
  humanWorkspaceContexts,
  workspaceContext,
  type ResolvedWorkspace,
} from "../../core/session/workspace";
import { AccessDeniedError } from "../../errors";
import { accessRequests } from "../access-requests/schema";
import { heldReplies } from "../agent-work/owner/execution-limits";
import { routinesAwaitingApproval } from "../agent-work/routines/awaiting-approval";
import { agentRoutines } from "../agent-work/routines/routines.schema";
import { needsYouKeys } from "../agent-work/status/needs-you";
import { crmDeals } from "../crm/schema";
import { precomputedConversationVisible } from "../messaging/access";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import { notificationPreferences } from "../notifications/preferences/preferences.schema";
import { notifications } from "../notifications/schema";
import { tasks } from "../tasks/tasks.schema";
import { sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

const key = (prefix: string, id: SQLWrapper) => sql<string>`${prefix} || ${id}::text`.as("key");

/**
 * Every kind of Focus row `focusKeyRows` counts, with the realtime domain whose user-audience hint
 * tells its person, in every workspace they have open, that it changed. Clients of people with
 * several workspaces rely on these hints and read only every 10 minutes as a backstop. A new kind
 * of row needs an entry here, a hint, and a scenario in `hints.test.ts`.
 */
export const focusSources = {
  /** An unread direct notification: notification inserts. Reads hint the reader. */
  "direct-notification": "attention",
  /** An open task due today: task activity that moves it, sent to its assignee. */
  "due-task": "attention",
  /** An open deal past its expected close: deal activity that moves it, sent to its owner. */
  "overdue-deal": "attention",
  /** A connection request to the workspace: sent to its admins. */
  "connection-request": "attention",
  /** An agent request, stopped turn or uncertain item: agent-work hints reach the owner. */
  "agent-needs-you": "agent-work",
  /** A routine an agent changed: agent-work hints reach the owner. */
  "routine-approval": "agent-work",
  /** An invitation to a workspace: organization hints reach the invited person. */
  "workspace-invitation": "organization",
  "access-request": "attention",
} as const satisfies Record<string, RealtimeDomain>;
export type FocusSource = keyof typeof focusSources;

/** The workspaces whose Focus the account sees, in membership order. */
export async function attentionWorkspaces(db: DatabaseExecutor, userId: string) {
  // The contexts come keyed by membership, so the memberships need no read of their own.
  const workspaces = await humanWorkspaceContexts(db, userId);
  const resolved: (ResolvedWorkspace & { organizationId: string })[] = [];
  for (const [organizationId, workspace] of workspaces) {
    const found =
      workspace ??
      (await workspaceContext(db, { userId, organizationId }).catch((error: Error) => {
        if (error instanceof AccessDeniedError) return null;
        throw error;
      }));
    if (found) resolved.push({ ...found, organizationId });
  }
  return resolved;
}

const accessRequesterActor = alias(actors, "req_actor");

function joinedEntityColumns(tableAlias: string) {
  return {
    organizationId: sql.raw(`${tableAlias}.organization_id`),
    entityId: sql.raw(`${tableAlias}.entity_id`),
    entityType: sql.raw(`${tableAlias}.entity_type`),
    deletedAt: sql.raw(`${tableAlias}.deleted_at`),
  };
}

/**
 * Every Focus key of the account, as `(organization_id, key)` rows. A key names one row a person
 * sees in Focus: an agent's Needs you entry, a routine awaiting approval, an Inbox group with an
 * unread direct notification, a record due or overdue, or an invitation. A record that is both
 * newly assigned and due is one `entity:` key. Workspace invitations belong to the account and
 * have no organization.
 *
 * All workspace sources read from one shared `workspaces` CTE so statement size, parameter count,
 * and plan shape stay O(1) regardless of how many workspaces the account belongs to.
 */
async function focusKeyQuery(db: DatabaseExecutor, userId: string) {
  const resolved = await attentionWorkspaces(db, userId);
  const organizationIds = resolved.map((entry) => entry.organizationId);
  const actorEntityIds = resolved.map((entry) => entry.actor.entityId);
  const wsAccess: PrecomputedAccessColumns = {
    organizationId: sql`w.organization_id`,
    permissionActorId: sql`w.actor_entity_id`,
    isMember: sql`true`,
    isAdmin: sql`w.is_admin`,
    disabledTypesRef: sql`disabled_entity_types`,
    multiWorkspace: true,
  };
  const accessEntityCols = joinedEntityColumns("ae");
  const projectEntityCols = joinedEntityColumns("pe");
  const dealEntityCols = joinedEntityColumns("de");
  const held = heldReplies(
    db,
    undefined,
    undefined,
    (conversation) => sql`EXISTS (
    SELECT 1 FROM workspaces hw
    LEFT JOIN ${messagingParticipants} hwp
      ON hwp.conversation_id = ${conversation.id}
      AND hwp.actor_entity_id = hw.actor_entity_id
      AND hwp.left_at IS NULL
    WHERE hw.organization_id = root.organization_id
      AND root.owner_user_id = ${userId}
      AND ${precomputedConversationVisible(
        {
          organizationId: sql`hw.organization_id`,
          permissionActorId: sql`hw.actor_entity_id`,
          isMember: sql`true`,
          isAdmin: sql`hw.is_admin`,
          disabledTypesRef: sql`disabled_entity_types`,
          multiWorkspace: true,
          userId,
          memberCreatedAt: sql`hw.member_created_at`,
          ownParticipant: {
            conversationId: sql`hwp.conversation_id`,
            organizationId: sql`hwp.organization_id`,
            consentedAt: sql`hwp.consented_at`,
          },
        },
        conversation,
      )}
  )`,
  ).as("held_reply");
  const directNotifications = sql`
    SELECT DISTINCT w.organization_id,
      CASE WHEN ${notifications.entityId} IS NOT NULL
        THEN 'entity:' || ${notifications.entityId}::text
        ELSE 'thread:' || coalesce(${messagingMessages.threadId}, ${messagingMessages.id})::text
      END AS key
    FROM workspaces w
    JOIN ${notifications} ON ${notifications.organizationId} = w.organization_id
      AND ${notifications.recipientActorEntityId} = w.actor_entity_id
      AND ${notifications.readAt} IS NULL
      AND ${notifications.kind} IN ('mention', 'assignment', 'reply', 'message')
    LEFT JOIN ${messagingMessages}
      ON ${notifications.entityId} IS NULL
      AND ${messagingMessages.id} = ${notifications.messageId}
    LEFT JOIN ${messagingConversations}
      ON ${messagingConversations.id} = ${messagingMessages.conversationId}
    LEFT JOIN ${messagingParticipants} own_p
      ON own_p.conversation_id = ${messagingConversations.id}
      AND own_p.actor_entity_id = w.actor_entity_id
      AND own_p.left_at IS NULL
    WHERE (
      ${notifications.kind} IN ('mention', 'assignment')
      OR (
        (${notifications.kind} = 'reply' OR ${messagingConversations.kind} IN ('dm', 'agent_dm', 'group'))
        AND (
          own_p.conversation_id IS NULL
          OR (
            coalesce(own_p.notification_level, '') <> 'nothing'
            AND (own_p.notifications_muted_until IS NULL OR own_p.notifications_muted_until <= now())
          )
        )
      )
    )
    AND (
      (${notifications.entityId} IS NOT NULL
        AND ${precomputedEntityReadable(wsAccess, notifications.entityId, "view", contextEntityTypes)})
      OR (${notifications.entityId} IS NULL
        AND ${messagingConversations.id} IS NOT NULL
        AND ${messagingMessages.deletedAt} IS NULL
        AND ${precomputedConversationVisible({
          ...wsAccess,
          userId,
          memberCreatedAt: sql`w.member_created_at`,
          ownParticipant: {
            conversationId: sql`own_p.conversation_id`,
            organizationId: sql`own_p.organization_id`,
            consentedAt: sql`own_p.consented_at`,
          },
        })})
    )
  `;
  const accessRequestKeys = sql`
    SELECT w.organization_id, 'access:' || ar.id::text AS key
    FROM workspaces w
    JOIN ${accessRequests} ar ON ar.organization_id = w.organization_id AND ar.status = 'pending'
    JOIN ${entities} ae ON ae.organization_id = ar.organization_id
      AND ae.entity_id = ar.resource_entity_id
      AND ae.access_entity_id = ae.entity_id
      AND ae.archived_at IS NULL
    JOIN ${actors} req_actor ON req_actor.organization_id = ar.organization_id
      AND req_actor.entity_id = ar.requester_actor_entity_id
      AND ${activeActorCondition(accessRequesterActor)}
    JOIN ${user} req_user ON req_user.id = req_actor.user_id
    JOIN ${entities} req_entity ON req_entity.organization_id = req_actor.organization_id
      AND req_entity.entity_id = req_actor.entity_id
      AND req_entity.deleted_at IS NULL
    WHERE ${precomputedJoinedEntityReadable(wsAccess, accessEntityCols, accessEntityCols, "owner")}
  `;
  const dueTaskKeys = sql`
    SELECT w.organization_id, 'entity:' || t.entity_id::text AS key
    FROM workspaces w
    JOIN ${tasks} t ON t.organization_id = w.organization_id
      AND t.status NOT IN ('completed', 'canceled')
      AND t.due_date <= (SELECT today FROM account_info)
    JOIN ${entities} te ON te.organization_id = t.organization_id
      AND te.entity_id = t.entity_id
      AND te.responsible_actor_entity_id = w.actor_entity_id
      AND te.deleted_at IS NULL AND te.archived_at IS NULL
    JOIN ${entities} pe ON pe.organization_id = t.organization_id
      AND pe.entity_id = t.project_entity_id
      AND pe.entity_type = 'project'
      AND pe.archived_at IS NULL
    WHERE ${precomputedJoinedEntityReadable(wsAccess, projectEntityCols, projectEntityCols, "view", ["project"])}
  `;
  const overdueDealKeys = sql`
    SELECT w.organization_id, 'entity:' || d.entity_id::text AS key
    FROM workspaces w
    JOIN ${crmDeals} d ON d.organization_id = w.organization_id
      AND d.outcome = 'open'
      AND d.expected_close_date < (SELECT today FROM account_info)
    JOIN ${entities} de ON de.organization_id = d.organization_id
      AND de.entity_id = d.entity_id
      AND de.responsible_actor_entity_id = w.actor_entity_id
      AND de.archived_at IS NULL
    WHERE ${precomputedJoinedEntityReadable(wsAccess, dealEntityCols, dealEntityCols, "view", ["deal"])}
  `;
  const connectionRequestKeys = sql`
    SELECT w.organization_id, 'sharing:' || ci.id::text AS key
    FROM workspaces w
    JOIN ${connectionInvitations} ci ON ci.organization_id <> w.organization_id
      AND ci.status = 'pending'
      AND ci.expires_at > now()
      AND (ci.target_organization_id = w.organization_id OR ci.email = (SELECT email FROM account_info))
    JOIN ${organization} co ON co.id = ci.organization_id
    WHERE w.is_admin
  `;
  const sets = [
    directNotifications,
    accessRequestKeys,
    dueTaskKeys,
    overdueDealKeys,
    connectionRequestKeys,
    sql`SELECT organization_id, key FROM (${needsYouKeys(userId, organizationIds)}) needs_you`,
    sql`SELECT organization_id, key FROM ${routinesAwaitingApproval(db, userId, organizationIds, {
      organizationId: sql<string>`${agentRoutines.organizationId}`.as("organization_id"),
      key: key("routine:", agentRoutines.id),
    })} routines`,
    sql`SELECT ${held.organizationId} AS organization_id, 'limit:' || ${held.itemId}::text AS key
      FROM ${held} WHERE ${held.ownerId} = ${userId}
        AND ${held.organizationId} = ANY(${sql.param(organizationIds)}::text[])`,
    sql`SELECT NULL::text AS organization_id, key FROM ${pendingWorkspaceInvitations(db, userId, {
      key: key("invitation:", invitation.id),
    })} invitations`,
  ];
  const ctes = sql`
    WITH account_info AS (
      SELECT u.email, np.time_zone,
        (now() AT TIME ZONE coalesce(np.time_zone, 'UTC'))::date AS today
      FROM ${user} u
      LEFT JOIN ${notificationPreferences} np ON np.user_id = u.id
      WHERE u.id = ${userId}
    ),
    workspaces AS (${activeHumanWorkspacesQuery(userId, organizationIds, actorEntityIds)}),
    disabled_entity_types AS (${workspacesDisabledEntityTypesQuery(sql`workspaces`)}),
    attention AS (${sql.join(sets, sql` UNION ALL `)})
  `;
  return { ctes, organizationIds };
}

/** The account's Focus keys, for tests that compare them with the Focus lists. */
export async function accountAttentionKeys(db: DatabaseExecutor, userId: string) {
  const { ctes } = await focusKeyQuery(db, userId);
  return db.execute<{ organizationId: string | null; key: string }>(sql`
    ${ctes}
    SELECT DISTINCT organization_id AS "organizationId", key FROM attention
  `);
}

/** How many Focus rows need the person: in each workspace, and in the account as a whole. */
export async function accountAttention(
  db: DatabaseExecutor,
  userId: string,
): Promise<AttentionSummary> {
  const { ctes, organizationIds } = await focusKeyQuery(db, userId);
  // The stored zone rides on the total row, so the client needs no settings read to compare it.
  const counts = await db.execute<{
    organizationId: string | null;
    total: boolean;
    count: number;
    timeZone: string | null;
  }>(
    sql`
    ${ctes}
    SELECT organization_id AS "organizationId", GROUPING(organization_id) = 1 AS total,
      count(DISTINCT key)::int AS count,
      (SELECT time_zone FROM account_info) AS "timeZone"
    FROM attention GROUP BY GROUPING SETS ((organization_id), ())
  `,
  );
  const byOrganization = new Map(
    counts.flatMap((row) =>
      !row.total && row.organizationId ? [[row.organizationId, row.count] as const] : [],
    ),
  );
  const total = counts.find((row) => row.total);
  return {
    count: total?.count ?? 0,
    organizations: organizationIds.map((organizationId) => ({
      organizationId,
      count: byOrganization.get(organizationId) ?? 0,
    })),
    timeZone: total?.timeZone ?? null,
  };
}
