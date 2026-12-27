import type { contactRecordTypes } from "@substrate/contracts/contacts/records";

import { entities } from "../../core/entities/schema";
import { entityCursor, type RepositoryContext } from "../../core/repository-context";
import { and, asc, eq, sql, type AnyColumn } from "drizzle-orm";

/** Keep the cursor comparison identical to the case-insensitive name/ID order. */
export function namePage(
  context: RepositoryContext,
  type: keyof typeof contactRecordTypes,
  title: AnyColumn,
  id: AnyColumn,
  afterEntityId?: string,
) {
  const after = entityCursor(afterEntityId);
  const cursor = context.db
    .select({ name: sql`lower(${entities.title})`, id: entities.entityId })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, context.scope.organizationId),
        eq(entities.entityType, type),
        after ? eq(entities.entityId, after) : undefined,
        context.readable(entities.entityId, "view", type),
      ),
    );
  return {
    after: after ? sql`(lower(${title}), ${id}) > (${cursor})` : undefined,
    order: [asc(sql`lower(${title})`), asc(id)],
  };
}
