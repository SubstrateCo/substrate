import { agentWorkItems } from "./work-items.schema";
import { sql } from "drizzle-orm";

/**
 * Shared typed SQL accessors for `agent_work_items.source_ref` JSONB pointers.
 * Keeps JSONB keys and casts in one place without duplicating stored relational columns.
 */
export const sourceRefSql = {
  subscriptionIdText: sql<string>`${agentWorkItems.sourceRef}->>'subscriptionId'`,
  subscriptionIdUuid: sql<string>`(${agentWorkItems.sourceRef}->>'subscriptionId')::uuid`,
  revision: sql<number>`(${agentWorkItems.sourceRef}->>'revision')::integer`,
  setInTurnIdText: sql<string>`${agentWorkItems.sourceRef}->>'setInTurnId'`,
  setInTurnIdUuid: sql<string>`(${agentWorkItems.sourceRef}->>'setInTurnId')::uuid`,
  continuationParentTurnIdText: sql<string>`coalesce(${agentWorkItems.sourceRef}->>'setInTurnId', ${agentWorkItems.sourceRef}->>'turnId')`,
  lineageParentTurnIdText: sql<string>`coalesce(${agentWorkItems.sourceRef}->>'setInTurnId', ${agentWorkItems.sourceRef}->>'turnId', ${agentWorkItems.goalTurnId}::text)`,
  threadIdText: sql<string>`${agentWorkItems.sourceRef}->'thread'->>'id'`,
  threadSealedText: sql<string | null>`${agentWorkItems.sourceRef}->'thread'->>'sealed'`,
  threadPresent: sql`${agentWorkItems.sourceRef}->'thread'`,
  lastMessageIdUuid: sql<string>`(${agentWorkItems.sourceRef}->'messageIds'->>-1)::uuid`,
};
