import type { AttentionSummary } from "@substrate/contracts/attention";
import type { RealtimeDomain } from "@substrate/contracts/realtime";

import { incomingConnectionRequests } from "../../core/connections/invitations";
import { connectionInvitations } from "../../core/connections/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { invitation } from "../../core/organizations/schema";
import { pendingWorkspaceInvitations } from "../../core/organizations/user-invitations";
import {
  humanWorkspaceContexts,
  workspaceContext,
  type ResolvedWorkspace,
} from "../../core/session/workspace";
import { AccessDeniedError } from "../../errors";
import { pendingAccessRequests } from "../access-requests/repository";
import { heldReplies } from "../agent-work/owner/execution-limits";
import { routinesAwaitingApproval } from "../agent-work/routines/awaiting-approval";
import { agentRoutines } from "../agent-work/routines/routines.schema";
import { needsYouKeys } from "../agent-work/status/needs-you";
import { overdueDeals } from "../crm/deals/owned";
import { crmDeals } from "../crm/schema";
import { directUnreadGroupKeys } from "../notifications/groups";
import { localToday } from "../notifications/preferences/preferences";
import { notificationPreferences } from "../notifications/preferences/preferences.schema";
import { dueTasks } from "../tasks/queries/attention";
import { tasks } from "../tasks/tasks.schema";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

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

/**
 * Every Focus key of the account, as `(organization_id, key)` rows. A key names one row a person
 * sees in Focus: an agent's Needs you entry, a routine awaiting approval, an Inbox group with an
 * unread direct notification, a record due or overdue, or an invitation. A record that is both
 * newly assigned and due is one `entity:` key. Workspace invitations belong to the account and
 * have no organization. The statements are the same for any amount of work.
 */
async function focusKeyRows(db: DatabaseExecutor, userId: string) {
  const today = localToday(userId);
  const sets: SQL[] = [];
  const organizationIds: string[] = [];
  for (const resolved of await attentionWorkspaces(db, userId)) {
    const { context, organizationId } = resolved;
    const identity = { userId, organizationId };
    const keys = [
      directUnreadGroupKeys(context, identity),
      sql`SELECT 'access:' || id::text AS key FROM (${pendingAccessRequests(context)}) requests`,
      sql`SELECT key FROM ${dueTasks(context, today, { key: key("entity:", tasks.entityId) })} due`,
      sql`SELECT key FROM ${overdueDeals(context, today, { key: key("entity:", crmDeals.entityId) })} overdue`,
    ];
    if (resolved.admin)
      keys.push(
        sql`SELECT key FROM ${incomingConnectionRequests(db, identity, {
          key: key("sharing:", connectionInvitations.id),
        })} sharing`,
      );
    sets.push(sql`SELECT ${organizationId}::text AS organization_id, key
      FROM (${sql.join(keys, sql` UNION ALL `)}) focus`);
    organizationIds.push(organizationId);
  }
  if (organizationIds.length) {
    const held = heldReplies(db).as("held_reply");
    // Each organization's agent work is the owner's own, read for all organizations at once.
    sets.push(
      sql`SELECT organization_id, key FROM (${needsYouKeys(userId, organizationIds)}) needs_you`,
      sql`SELECT organization_id, key FROM ${routinesAwaitingApproval(db, userId, organizationIds, {
        organizationId: sql<string>`${agentRoutines.organizationId}`.as("organization_id"),
        key: key("routine:", agentRoutines.id),
      })} routines`,
      sql`SELECT ${held.organizationId} AS organization_id, 'limit:' || ${held.itemId}::text AS key
        FROM ${held} WHERE ${held.ownerId} = ${userId}
          AND ${held.organizationId} = ANY(${sql.param(organizationIds)}::text[])`,
    );
  }
  sets.push(
    sql`SELECT NULL::text AS organization_id, key FROM ${pendingWorkspaceInvitations(db, userId, {
      key: key("invitation:", invitation.id),
    })} invitations`,
  );
  return { rows: sql.join(sets, sql` UNION ALL `), organizationIds };
}

/** The account's Focus keys, for tests that compare them with the Focus lists. */
export async function accountAttentionKeys(db: DatabaseExecutor, userId: string) {
  const { rows } = await focusKeyRows(db, userId);
  return db.execute<{ organizationId: string | null; key: string }>(sql`
    SELECT DISTINCT organization_id AS "organizationId", key FROM (${rows}) attention
  `);
}

/** How many Focus rows need the person: in each workspace, and in the account as a whole. */
export async function accountAttention(
  db: DatabaseExecutor,
  userId: string,
): Promise<AttentionSummary> {
  const { rows, organizationIds } = await focusKeyRows(db, userId);
  // The stored zone rides on the total row, so the client needs no settings read to compare it.
  const counts = await db.execute<{
    organizationId: string | null;
    total: boolean;
    count: number;
    timeZone: string | null;
  }>(
    sql`
    WITH attention AS (${rows})
    SELECT organization_id AS "organizationId", GROUPING(organization_id) = 1 AS total,
      count(DISTINCT key)::int AS count,
      (SELECT ${notificationPreferences.timeZone} FROM ${notificationPreferences}
        WHERE ${notificationPreferences.userId} = ${userId}) AS "timeZone"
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
