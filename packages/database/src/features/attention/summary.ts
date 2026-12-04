import { needsYouItems } from "@substrate/contracts/agent-work/needs-you";
import type { AttentionSummary } from "@substrate/contracts/attention";

import type { DatabaseExecutor } from "../../core/executor";
import { member } from "../../core/organizations/schema";
import { workspaceContext } from "../../core/session/workspace";
import { AccessDeniedError } from "../../errors";
import { queryNeedsYou } from "../agent-work/status/needs-you";
import { createMessagingRepository } from "../messaging/service";
import { notificationAttentionKeys } from "../notifications/groups";
import { eq, sql, type SQL } from "drizzle-orm";

export async function accountAttention(
  db: DatabaseExecutor,
  userId: string,
): Promise<AttentionSummary> {
  const memberships = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId));
  const sets: SQL[] = [];
  const organizationIds: string[] = [];
  for (const { organizationId } of memberships) {
    const identity = { userId, organizationId };
    const resolved = await workspaceContext(db, identity).catch((error: Error) => {
      if (error instanceof AccessDeniedError) return null;
      throw error;
    });
    if (!resolved) continue;
    const [messages, needsYou] = await Promise.all([
      createMessagingRepository(db, identity, resolved).unreadMessageQuery(),
      queryNeedsYou(db, identity),
    ]);
    const keys: string[] = [];
    const items = needsYouItems(needsYou);
    for (const request of items.requests) keys.push(`request:${request.id}`);
    for (const turn of items.turns) keys.push(`turn:${turn.id}`);
    for (const item of items.items) keys.push(`item:${item.id}`);
    for (const agent of items.agents) keys.push(`agent:${agent.userAgentId}`);
    const sources = [
      sql`SELECT 'message:' || id::text AS key FROM (${messages}) unread`,
      notificationAttentionKeys(resolved.context, identity),
    ];
    if (keys.length)
      sources.push(
        sql`SELECT unnest(ARRAY[${sql.join(
          keys.map((key) => sql`${key}`),
          sql`, `,
        )}]::text[]) AS key`,
      );
    sets.push(sql`SELECT ${organizationId}::text AS organization_id, key
      FROM (${sql.join(sources, sql` UNION ALL `)}) attention`);
    organizationIds.push(organizationId);
  }
  if (!sets.length) return { count: 0, organizations: [] };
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
