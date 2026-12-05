import type { AttentionSummary } from "@substrate/contracts/attention";

import type { DatabaseExecutor } from "../../core/executor";
import { member } from "../../core/organizations/schema";
import { humanWorkspaceContexts, workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError } from "../../errors";
import { needsYouKeys } from "../agent-work/status/needs-you";
import { createMessagingRepository } from "../messaging/service";
import { notificationAttentionKeys } from "../notifications/groups";
import { eq, sql, type SQL } from "drizzle-orm";

export async function accountAttention(
  db: DatabaseExecutor,
  userId: string,
): Promise<AttentionSummary> {
  const [memberships, workspaces] = await Promise.all([
    db
      .select({ organizationId: member.organizationId })
      .from(member)
      .where(eq(member.userId, userId)),
    humanWorkspaceContexts(db, userId),
  ]);
  const sets: SQL[] = [];
  const organizationIds: string[] = [];
  for (const { organizationId } of memberships) {
    const identity = { userId, organizationId };
    const workspace = workspaces.get(organizationId);
    if (workspace === undefined) continue;
    const resolved =
      workspace ??
      (await workspaceContext(db, identity).catch((error: Error) => {
        if (error instanceof AccessDeniedError) return null;
        throw error;
      }));
    if (!resolved) continue;
    const messages = await createMessagingRepository(db, identity, resolved).unreadMessageQuery();
    sets.push(sql`SELECT ${organizationId}::text AS organization_id, key
      FROM (${sql.join(
        [
          sql`SELECT 'message:' || id::text AS key FROM (${messages}) unread`,
          notificationAttentionKeys(resolved.context, identity),
        ],
        sql` UNION ALL `,
      )}) attention`);
    organizationIds.push(organizationId);
  }
  if (!sets.length) return { count: 0, organizations: [] };
  // Each organization's agent work is the owner's own, read for all organizations at once.
  sets.push(
    sql`SELECT organization_id, key FROM (${needsYouKeys(userId, organizationIds)}) needs_you`,
  );
  const counts = await db.execute<{ organizationId: string | null; count: number }>(sql`
    WITH attention AS (${sql.join(sets, sql` UNION ALL `)})
    SELECT organization_id AS "organizationId", count(DISTINCT key)::int AS count
    FROM attention GROUP BY GROUPING SETS ((organization_id), ())
  `);
  const byOrganization = new Map(counts.map((row) => [row.organizationId, row.count]));
  return {
    count: byOrganization.get(null) ?? 0,
    organizations: organizationIds.map((organizationId) => ({
      organizationId,
      count: byOrganization.get(organizationId) ?? 0,
    })),
  };
}
