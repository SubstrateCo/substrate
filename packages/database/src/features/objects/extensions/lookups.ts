import type { LookupCellValue } from "@substrate/contracts/objects/fields";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { accessContainerOn } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import { fieldActive } from "../../../core/objects/availability";
import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import { objectExtensionReferences } from "../../../core/objects/extensions/schema";
import {
  isWorkspaceObject,
  workspaceObjectTable,
} from "../../../core/objects/storage/migrations/plan";
import { readableJoinedEntity } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { objectVariantCatalogs, objectVariantRecords } from "../variants/schema";
import { lookupBindings, projectOwner } from "./lookup-definitions";
import { inScopeExtensionReference } from "./record-adapters";
import { and, asc, eq, inArray, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

interface TaskScope {
  projectId: string;
  selection: string | null;
  variants: { id: string; fields: string[] }[];
}

// Read membership in the same snapshot as the retained cells. Only field IDs are needed.
function taskScope(task: {
  organizationId: SQLWrapper;
  entityId: SQLWrapper;
  accessEntityId: SQLWrapper;
}) {
  return sql<TaskScope | null>`(
    SELECT jsonb_build_object('projectId', c.scope_id, 'selection', r.variant_id,
      'variants', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v->>'id',
        'fields', jsonb_path_query_array(v, '$.fields[*].fieldId'))), '[]'::jsonb)
        FROM jsonb_array_elements(c.catalog->'variants') v))
    FROM ${objectVariantCatalogs} c
    LEFT JOIN ${objectVariantRecords} r ON r.organization_id = c.organization_id
      AND r.object_key = c.object_key AND r.scope_id = c.scope_id AND r.entity_id = ${task.entityId}
    WHERE c.organization_id = ${task.organizationId} AND c.object_key = 'task'
      AND c.scope_id = ${task.accessEntityId}
  )`;
}

function applies(scope: TaskScope | null | undefined, id: string) {
  if (!scope) return true;
  if (!scope.variants.some((variant) => variant.fields.includes(id))) return true;
  const selected =
    scope.selection ?? standardTaskConfiguration(scope.projectId).catalog.defaultVariantId;
  return scope.variants.some((variant) => variant.id === selected && variant.fields.includes(id));
}

/** One joined read per target object for the whole page. No target IDs or placeholders leave it. */
export async function resolveLookupValues(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityIds: string[],
  fieldIds: string[],
) {
  const result = new Map<string, Record<string, LookupCellValue>>();
  const { organizationId, objectKey } = schema;
  if (!entityIds.length || !isWorkspaceObject(objectKey)) return result;
  const bindings = await lookupBindings(ctx, schema, fieldIds);
  const refs = objectExtensionReferences;
  const source = alias(entities, "lookup_source");
  const sourceContainer = alias(entities, "lookup_source_container");
  const container = alias(entities, "lookup_target_container");
  for (const target of new Set(bindings.map((binding) => binding.target))) {
    const selected = bindings.filter((item) => item.target === target);
    const byId = new Map(selected.map(({ lookup }) => [lookup.id, lookup]));
    const table = workspaceObjectTable(organizationId, target);
    // An unreadable field contributes no key. A readable SQL NULL contributes one null value.
    const cells = selected.map(({ lookup, projectId, field }) => {
      const targetProject = projectOwner(field.owner);
      const allowed = and(
        eq(refs.fieldId, lookup.referenceFieldId),
        projectId ? eq(source.accessEntityId, projectId) : undefined,
        targetProject ? eq(entities.accessEntityId, targetProject) : undefined,
        fieldActive(organizationId, objectKey, lookup.id),
        fieldActive(organizationId, target, lookup.targetFieldId),
      );
      const column = field.binding.partition === "header" ? entities.title : field.binding.select;
      const value =
        field.type === "datetime"
          ? sql`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
          : column;
      return sql`case when ${allowed} then jsonb_build_object(${lookup.id}::text, ${value}) else '{}'::jsonb end`;
    });
    const rows = await ctx.db
      .select({
        entityId: refs.entityId,
        ...(objectKey === "task" && { fromTask: taskScope(source) }),
        ...(target === "task" && { toTask: taskScope(entities) }),
        cells: sql<
          Record<string, LookupCellValue["values"][number]>
        >`${sql.join(cells, sql` || `)}`,
      })
      .from(refs)
      .innerJoin(
        source,
        and(
          eq(source.organizationId, refs.organizationId),
          eq(source.entityId, refs.entityId),
          eq(source.entityType, refs.objectKey),
        ),
      )
      .innerJoin(
        sourceContainer,
        and(
          eq(sourceContainer.organizationId, source.organizationId),
          eq(sourceContainer.entityId, source.accessEntityId),
        ),
      )
      .innerJoin(
        entities,
        and(
          eq(entities.organizationId, refs.organizationId),
          eq(entities.entityId, refs.referencedEntityId),
          eq(entities.entityType, target),
        ),
      )
      .innerJoin(container, accessContainerOn(container))
      .innerJoin(
        table,
        sql`${table}.organization_id = ${entities.organizationId} and ${table}.entity_id = ${entities.entityId}`,
      )
      .where(
        and(
          eq(refs.organizationId, organizationId),
          eq(refs.objectKey, objectKey),
          inArray(refs.entityId, entityIds),
          inArray(refs.fieldId, [
            ...new Set(selected.map(({ lookup }) => lookup.referenceFieldId)),
          ]),
          inScopeExtensionReference,
          readableJoinedEntity(ctx.scope, source, sourceContainer, "view", [objectKey]),
          readableJoinedEntity(ctx.scope, entities, container, "view", [target]),
        ),
      )
      .orderBy(asc(refs.position));
    for (const row of rows) {
      for (const [id, value] of Object.entries(row.cells)) {
        const lookup = byId.get(id)!;
        if (
          !applies(row.fromTask, id) ||
          !applies(row.fromTask, lookup.referenceFieldId) ||
          !applies(row.toTask, lookup.targetFieldId)
        )
          continue;
        const record = result.get(row.entityId) ?? {};
        const cell = (record[id] ??= { type: "lookup", values: [] });
        cell.values.push(value);
        result.set(row.entityId, record);
      }
    }
  }
  return result;
}
