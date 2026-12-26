import type { TableColumn } from "@substrate/contracts/tables/input";

import { requireOpenAccess } from "../../core/entities/archive";
import type { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { tableRowReferences, tableRows } from "./schema";
import { and, eq, sql } from "drizzle-orm";

/** An exact target is a table identity, never its label or a broad record type. */
export async function validateReferenceColumnChanges(
  ctx: RepositoryContext,
  tableId: string,
  before: TableColumn[],
  after: TableColumn[],
) {
  for (const column of after) {
    if (column.type !== "record") continue;
    const previous = before.find((field) => field.id === column.id);
    const previousTarget = previous?.type === "record" ? previous.targetTableId : undefined;
    if (column.targetTableId === undefined) {
      if (column.types.includes("table_row"))
        throw new ValidationError("A table-row record field requires an exact target table.");
      if (previousTarget !== undefined) {
        const retained = await ctx.db
          .select({ id: tableRowReferences.referencedEntityId })
          .from(tableRowReferences)
          .where(
            and(
              eq(tableRowReferences.organizationId, ctx.scope.organizationId),
              eq(tableRowReferences.tableEntityId, tableId),
              eq(tableRowReferences.columnId, column.id),
            ),
          )
          .limit(1);
        if (retained.length)
          throw new ValidationError(
            "Clear the field's references before changing its target type.",
          );
      }
      continue;
    }
    if (column.types.length !== 1 || column.types[0] !== "table_row")
      throw new ValidationError("An exact table target requires a table-row record field.");
    const restored = previous?.retired && !column.retired;
    if (previous?.type === "record" && previousTarget === column.targetTableId && !restored)
      continue;
    if (column.targetTableId !== tableId) {
      const target = await ctx.requireAccess(column.targetTableId, "view", { type: "table" });
      requireOpenAccess(target);
    }
    const invalid = await ctx.db
      .select({ id: tableRowReferences.referencedEntityId })
      .from(tableRowReferences)
      .leftJoin(
        tableRows,
        and(
          eq(tableRows.organizationId, tableRowReferences.organizationId),
          eq(tableRows.entityId, tableRowReferences.referencedEntityId),
          eq(tableRows.tableEntityId, column.targetTableId),
        ),
      )
      .where(
        and(
          eq(tableRowReferences.organizationId, ctx.scope.organizationId),
          eq(tableRowReferences.tableEntityId, tableId),
          eq(tableRowReferences.columnId, column.id),
          sql`${tableRows.entityId} IS NULL`,
        ),
      )
      .limit(1);
    if (invalid.length)
      throw new ValidationError(
        "Existing references do not belong to the configured target table.",
      );
  }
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
  inverseName?: string;
}

export function referenceDefinition(
  tableId: string,
  column: Extract<TableColumn, { type: "record" }>,
  targetTableId: string | null = column.targetTableId ?? null,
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
    inverseName: column.inverseName,
  };
}
