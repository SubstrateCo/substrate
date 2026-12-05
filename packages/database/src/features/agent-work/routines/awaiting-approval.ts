import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentRoutines } from "./routines.schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

/**
 * The owner's routines whose current revision waits for approval, in the given organizations.
 * An ended routine is ended, not waiting, and a deleted agent's routines never fire, as the
 * routines list groups them.
 */
export function routinesAwaitingApproval<T extends SelectedFields>(
  db: DatabaseExecutor,
  ownerUserId: string,
  organizationIds: string[],
  fields: T,
) {
  return db
    .select({ ...fields, id: agentRoutines.id })
    .from(agentRoutines)
    .innerJoin(
      userAgents,
      and(eq(userAgents.id, agentRoutines.userAgentId), isNull(userAgents.deletedAt)),
    )
    .where(
      and(
        eq(agentRoutines.ownerUserId, ownerUserId),
        sql`${agentRoutines.organizationId} = ANY(${sql.param(organizationIds)}::text[])`,
        sql`${agentRoutines.approvedRevision} IS DISTINCT FROM ${agentRoutines.revision}`,
        sql`NOT (coalesce(${agentRoutines.expiresAt} <= now(), false)
          OR coalesce(${agentRoutines.runsStarted} >= ${agentRoutines.maxRuns}, false))`,
      ),
    );
}
