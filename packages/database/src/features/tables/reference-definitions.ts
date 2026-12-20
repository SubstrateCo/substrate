import { recordHint } from "@substrate/contracts/realtime";
import type { TableColumn } from "@substrate/contracts/tables/input";

import { requireOpenAccess } from "../../core/entities/archive";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError, ValidationError } from "../../errors";
import { dataTables, tableColumns, tableRowReferences, tableRows } from "./schema";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";

/** Public broad columns retain their existing target-type narrowing semantics. */
export async function validateReferenceColumnChanges(
  ctx: RepositoryContext,
  tableId: string,
  before: TableColumn[],
  after: TableColumn[],
) {
  const changed = after.filter((column) => {
    if (column.type !== "record") return false;
    const previous = before.find((field) => field.id === column.id);
    return (
      previous?.type === "record" && JSON.stringify(previous.types) !== JSON.stringify(column.types)
    );
  });
  if (!changed.length) return;
  const constrained = await ctx.db
    .select({ id: tableColumns.id })
    .from(tableColumns)
    .where(
      and(
        eq(tableColumns.organizationId, ctx.scope.organizationId),
        eq(tableColumns.tableEntityId, tableId),
        inArray(
          tableColumns.id,
          changed.map((column) => column.id),
        ),
        isNotNull(tableColumns.referenceTargetTableId),
      ),
    );
  const constrainedIds = new Set(constrained.map((field) => field.id));
  if (changed.some((column) => constrainedIds.has(column.id)))
    throw new ValidationError(
      "An internally constrained field must keep its configured target type.",
    );
}

/** Internal metadata. Neither labels nor public entity-type lists identify a custom object. */
export interface TableReferenceDefinition {
  fieldId: string;
  owner: { type: "workspace"; tableId: string };
  cardinality: "one" | "many";
  target:
    | { type: "entities"; types: Extract<TableColumn, { type: "record" }>["types"] }
    | { type: "table"; tableId: string };
  inverse: "referenced_by_row";
}

export function referenceDefinition(
  tableId: string,
  column: Extract<TableColumn, { type: "record" }>,
  targetTableId: string | null,
): TableReferenceDefinition {
  return {
    fieldId: column.id,
    owner: { type: "workspace", tableId },
    cardinality: column.multiple ? "many" : "one",
    target:
      targetTableId === null
        ? { type: "entities", types: column.types }
        : { type: "table", tableId: targetTableId },
    inverse: "referenced_by_row",
  };
}

/** Trusted server provisioning, not a public Tables input. Uses the normal definition revision. */
export async function provisionReferenceTarget(
  ctx: RepositoryContext,
  input: { tableId: string; fieldId: string; targetTableId: string; expectedSchemaVersion: number },
) {
  return ctx.transaction(async (tx) => {
    const source = await tx.requireAccess(input.tableId, "edit", { type: "table" });
    const target = await tx.requireAccess(input.targetTableId, "view", { type: "table" });
    requireOpenAccess(source);
    requireOpenAccess(target);
    await tx.claimRoot(source);
    const [claimed] = await tx.db
      .update(dataTables)
      .set({ schemaVersion: sql`${dataTables.schemaVersion} + 1` })
      .where(
        and(
          eq(dataTables.organizationId, ctx.scope.organizationId),
          eq(dataTables.entityId, input.tableId),
          eq(dataTables.schemaVersion, input.expectedSchemaVersion),
        ),
      )
      .returning({ schemaVersion: dataTables.schemaVersion });
    if (!claimed)
      throw new ConflictError("The table schema changed. Reload the table before retrying.");
    const where = and(
      eq(tableColumns.organizationId, ctx.scope.organizationId),
      eq(tableColumns.tableEntityId, input.tableId),
      eq(tableColumns.id, input.fieldId),
    );
    const [field] = await tx.db.select().from(tableColumns).where(where);
    if (!field || field.definition.type !== "record")
      throw new ValidationError("An exact table target requires a table-row record field.");
    if (field.definition.types.length !== 1 || field.definition.types[0] !== "table_row")
      throw new ValidationError("An exact table target requires a table-row record field.");
    const referencesWhere = and(
      eq(tableRowReferences.organizationId, ctx.scope.organizationId),
      eq(tableRowReferences.tableEntityId, input.tableId),
      eq(tableRowReferences.columnId, input.fieldId),
    );
    const references = await tx.db.select().from(tableRowReferences).where(referencesWhere);
    if (references.length) {
      const targets = await tx.db
        .select({ entityId: tableRows.entityId })
        .from(tableRows)
        .where(
          and(
            eq(tableRows.organizationId, ctx.scope.organizationId),
            eq(tableRows.tableEntityId, input.targetTableId),
            inArray(
              tableRows.entityId,
              references.map((reference) => reference.referencedEntityId),
            ),
          ),
        );
      if (
        targets.length !== new Set(references.map((reference) => reference.referencedEntityId)).size
      )
        throw new ValidationError(
          "Existing references do not belong to the configured target table.",
        );
      // The source binding and its references change atomically; no duplicate inverse relation.
      await tx.db.delete(tableRowReferences).where(referencesWhere);
    }
    await tx.db
      .update(tableColumns)
      .set({ referenceTargetTableId: input.targetTableId })
      .where(where);
    if (references.length)
      await tx.db.insert(tableRowReferences).values(
        references.map((reference) => ({
          ...reference,
          referenceTargetKey: input.targetTableId,
          referencedTableEntityId: input.targetTableId,
        })),
      );
    await tx.updateHeader(input.tableId, {});
    tx.effects.hint(recordHint(ctx.scope.organizationId, source.entity, ["detail"]));
    return {
      schemaVersion: claimed.schemaVersion,
      definition: referenceDefinition(input.tableId, field.definition, input.targetTableId),
    };
  });
}
