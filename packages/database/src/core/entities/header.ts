import type { EntityType } from "@substrate/contracts/records";

import { entities } from "./schema";
import { and, eq, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/**
 * An alias of `entities` that reads one record type's header. Each type uses its own alias name,
 * so a query that joins several record types, or `entities` itself, can join each header.
 */
export function headerAlias<Name extends string>(name: Name) {
  return alias(entities, name);
}

type Keys = { organizationId: SQLWrapper; entityId: SQLWrapper };

/**
 * The stand-in labels for types whose records may have a blank title: a meeting without a subject,
 * or a row whose table has no primary column or whose primary cell is empty. This is the only
 * place that names untitled records.
 */
const untitled: Partial<Record<EntityType, string>> = {
  calendar_event: "Untitled meeting",
  table_row: "Untitled row",
};

/** The label that views show for an entity row: its title, or its type's stand-in when blank. */
export function displayTitle(header: { entityType: SQLWrapper; title: SQLWrapper } = entities) {
  const cases = Object.entries(untitled).map(
    ([type, label]) => sql`WHEN ${header.entityType} = ${type} THEN ${label}::text`,
  );
  return sql<string>`CASE WHEN btrim(${header.title}) = '' THEN CASE ${sql.join(cases, sql` `)}
    ELSE ${header.title} END ELSE ${header.title} END`;
}

/** `displayTitle` for an entity already read. */
export function displayTitleOf(entity: { entityType: EntityType; title: string }) {
  return entity.title.trim() ? entity.title : (untitled[entity.entityType] ?? entity.title);
}

/** Joins an `entities` alias to the access container of the `entities` row. */
export function accessContainerOn(container: Keys) {
  return and(
    eq(container.organizationId, entities.organizationId),
    eq(container.entityId, entities.accessEntityId),
  );
}

/** Joins a header alias to the domain row with the same entity. */
export function headerOn(header: Keys, row: Keys) {
  return and(eq(header.organizationId, row.organizationId), eq(header.entityId, row.entityId));
}
