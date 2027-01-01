import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import { heldReplies } from "../../agent-work/owner/execution-limits";
import { routinesAwaitingApproval } from "../../agent-work/routines/awaiting-approval";
import { agentRoutines } from "../../agent-work/routines/routines.schema";
import { needsYouKeys } from "../../agent-work/status/needs-you";
import { agentTurns } from "../../agent-work/turns/turns.schema";
import { desc, sql } from "drizzle-orm";

/**
 * The keys in agentWorkAlerts, without payloads, redaction or alert settings. Settings decide
 * whether to send, not whether a waiting item keeps its push deduplication row.
 */
export function agentPushCleanupKeys(
  db: DatabaseExecutor,
  candidates: { userId: string; key: string }[],
) {
  const owner = sql`owners.user_id`;
  const organizations = sql`owners.organization_ids`;
  const workspace = sql`workspace.organization_id`;
  const routines = routinesAwaitingApproval(db, owner, sql`ARRAY[${workspace}]`, {
    key: sql<string>`'routine:' || ${agentRoutines.id}::text`.as("key"),
  })
    .orderBy(desc(agentRoutines.updatedAt), desc(agentRoutines.id))
    .limit(100);
  const held = heldReplies(db, {
    kind: "owner",
    identity: { userId: owner, organizationId: workspace },
  }).limit(100);
  return db.execute<{ userId: string; key: string }>(sql`
    WITH candidates AS (
      SELECT * FROM jsonb_to_recordset(${JSON.stringify(
        candidates.map(({ userId, key }) => ({ userId, key })),
      )}::jsonb) AS candidate("userId" text, key text)
    ), owners AS (
      SELECT u.id AS user_id, ARRAY(
        SELECT m.organization_id FROM ${member} m
        LEFT JOIN ${actors} a ON a.organization_id = m.organization_id AND a.user_id = u.id
        LEFT JOIN ${entities} e ON e.organization_id = a.organization_id AND e.entity_id = a.entity_id
        WHERE m.user_id = u.id AND a.disabled_at IS NULL AND e.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM ${userAgents} ua
            WHERE ua.user_id = u.id AND ua.organization_id = m.organization_id)
      ) AS organization_ids
      FROM ${user} u WHERE u.id IN (SELECT "userId" FROM candidates)
        AND u.email_verified AND u.banned IS NOT TRUE
    )
    SELECT ${owner} AS "userId", present.key
    FROM owners CROSS JOIN LATERAL (
      SELECT CASE WHEN needs.key LIKE 'collaboration:%'
        THEN needs.key || ':' || t.collaboration_revision::text ELSE needs.key END AS key
      FROM (${needsYouKeys(owner, organizations)}) needs
      LEFT JOIN ${agentTurns} t ON needs.key = 'collaboration:' || t.id::text
      UNION ALL
      SELECT waiting.key FROM unnest(${organizations}) workspace(organization_id)
      CROSS JOIN LATERAL (
        SELECT routine.key FROM (${routines}) routine
        UNION ALL
        SELECT 'limit:' || held."itemId"::text AS key FROM (${held}) held
      ) waiting
    ) present
    WHERE EXISTS (SELECT 1 FROM candidates c WHERE c."userId" = ${owner} AND c.key = present.key)
  `);
}
