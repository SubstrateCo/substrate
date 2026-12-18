import { requireOpenRecord, unarchivedCondition } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import { sql, type SQLWrapper } from "drizzle-orm";

/**
 * Archives that block a change to a message reference: an archived work record or container, and
 * the archived record whose discussion holds the message. detachReference rejects through this
 * check, and messageWorkLinks' canRemove tests the same with referenceArchived, so the flag and
 * the write must agree.
 */
export async function requireReferenceUnarchived(
  ctx: RepositoryContext,
  workEntityId: string,
  subjectEntityId: string | null,
) {
  await requireOpenRecord(ctx, workEntityId);
  if (subjectEntityId) await requireOpenRecord(ctx, subjectEntityId);
}

/** SQL form of requireReferenceUnarchived. */
export function referenceArchived(
  organizationId: SQLWrapper,
  workEntityId: SQLWrapper,
  subjectEntityId: SQLWrapper,
) {
  return sql`(NOT ${unarchivedCondition(organizationId, workEntityId)}
    OR (${subjectEntityId} IS NOT NULL AND NOT ${unarchivedCondition(organizationId, subjectEntityId)}))`;
}
