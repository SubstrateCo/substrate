import { agentWorkItems } from "./work-items.schema";
import { sql } from "drizzle-orm";

/**
 * Shared typed SQL accessors for `agent_work_items.source_ref` JSONB pointers
 * that are not promoted to stored generated columns.
 */
export const sourceRefSql = {
  threadIdText: sql<string>`${agentWorkItems.sourceRef}->'thread'->>'id'`,
  threadSealedText: sql<string | null>`${agentWorkItems.sourceRef}->'thread'->>'sealed'`,
  threadPresent: sql`${agentWorkItems.sourceRef}->'thread'`,
  lastMessageIdUuid: sql<string>`(${agentWorkItems.sourceRef}->'messageIds'->>-1)::uuid`,
};
