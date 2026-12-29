import {
  variantWrite,
  type VariantCatalog,
  type VariantSelection,
  type VariantWrite,
} from "@substrate/contracts/objects/variants";
import { mutateRows, type MutateRows, type TableColumn } from "@substrate/contracts/tables/input";

import type { VariantChange } from "../../core/objects/events";
import { planVariant, validateVariantCatalog } from "../../core/objects/variants/rules";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError, ValidationError } from "../../errors";
import { activeVariantCatalog, catalogWhere } from "../objects/variants/catalog";
import { objectVariantCatalogs, objectVariantRecords } from "../objects/variants/schema";
import { resolveDefinition } from "./query/query";
import { and, eq, inArray, sql } from "drizzle-orm";

type RowMutation = MutateRows["mutations"][number];
export type VariantRowsWrite = Omit<MutateRows, "mutations"> & {
  mutations: (RowMutation & { variant?: VariantWrite })[];
};

/** Retain internal variant writes without widening the public Tables contract. */
export function parseVariantRows(raw: VariantRowsWrite): VariantRowsWrite {
  const variants = raw.mutations.map((row) =>
    row.variant === undefined ? undefined : variantWrite.parse(row.variant),
  );
  const input = mutateRows.parse({
    ...raw,
    mutations: raw.mutations.map(({ variant: _variant, ...row }) => row),
  });
  return {
    ...input,
    mutations: input.mutations.map((row, index) => {
      const variant = variants[index];
      if (variant && row.action === "delete")
        throw new ValidationError("Deleted rows cannot change variant.");
      return variant ? { ...row, variant } : row;
    }),
  };
}

type TableCatalog = { catalog: VariantCatalog; revision: number };

/** The table claim already serializes schema and row writes; do not add a catalog read per row. */
export function tableVariantCatalog(organizationId: string, tableId: string) {
  return sql<TableCatalog | null>`(SELECT jsonb_build_object(
      'catalog', ${objectVariantCatalogs.catalog}, 'revision', ${objectVariantCatalogs.revision})
    FROM ${objectVariantCatalogs}
    WHERE ${objectVariantCatalogs.organizationId} = ${organizationId}
      AND ${objectVariantCatalogs.objectKey} = 'table_row'
      AND ${objectVariantCatalogs.scopeId} = ${tableId}::uuid)`;
}

/** Called only inside the table claim. New entity IDs cannot have prior selections. */
export async function tableVariantBatch(
  ctx: RepositoryContext,
  tableId: string,
  configured: TableCatalog,
  columns: TableColumn[],
  updateIds: string[],
) {
  const { organizationId } = ctx.scope;
  const scope = { objectKey: "table_row" as const, scopeId: tableId };
  const { revision } = configured;
  const catalog = activeVariantCatalog(
    configured.catalog,
    columns.filter((column) => column.retired).map((column) => column.id),
  );
  const records = objectVariantRecords;
  const where = and(
    eq(records.organizationId, organizationId),
    eq(records.objectKey, scope.objectKey),
  );
  const selections = new Map<string, VariantSelection>();
  if (updateIds.length) {
    const rows = await ctx.db
      .select()
      .from(records)
      .where(and(where, inArray(records.entityId, updateIds)));
    for (const row of rows) {
      if (row.scopeId !== tableId)
        throw new ConflictError("The variant belongs to a different scope.");
      selections.set(row.entityId, {
        variantId: row.variantId,
        stateId: row.stateId ?? undefined,
        revision: row.revision,
        version: row.version,
      });
    }
  }
  const changes = new Map<string, VariantChange>();
  type Input = Pick<
    Parameters<typeof planVariant>[0],
    "creating" | "values" | "changedFieldIds" | "write"
  >;
  return {
    changes,
    prepare(entityId: string, input: Input) {
      const before = selections.get(entityId);
      const plan = planVariant({ ...input, current: before, catalog, revision });
      const after = plan.selection;
      if (after && after.version !== before?.version)
        changes.set(entityId, { ...scope, revision, before, after });
      return plan;
    },
    async save() {
      const [claimed] = await ctx.db
        .update(objectVariantCatalogs)
        .set({ writeRevision: sql`${objectVariantCatalogs.writeRevision} + 1` })
        .where(and(catalogWhere(ctx, scope), eq(objectVariantCatalogs.revision, revision)))
        .returning({ revision: objectVariantCatalogs.revision });
      if (!claimed) throw new ConflictError("The variant catalog changed. Read it again.");
      const inserts = [];
      const updates = [];
      for (const [entityId, { before, after }] of changes) {
        const values = { entityId, ...after, stateId: after.stateId ?? null };
        if (before)
          updates.push({ ...values, oldVersion: before.version, oldRevision: before.revision });
        else inserts.push({ ...values, organizationId, ...scope });
      }
      const conflict = () => new ConflictError("The variant selection changed. Read it again.");
      if (inserts.length) {
        const created = await ctx.db
          .insert(records)
          .values(inserts)
          .onConflictDoNothing()
          .returning({ id: records.entityId });
        if (created.length !== inserts.length) throw conflict();
      }
      if (updates.length) {
        const written = await ctx.db
          .update(records)
          .set({
            variantId: sql`v."variantId"`,
            stateId: sql`v."stateId"`,
            version: sql`v.version`,
            revision,
          })
          .from(sql`jsonb_to_recordset(${JSON.stringify(updates)}::jsonb)
            AS v("entityId" uuid, "variantId" uuid, "stateId" uuid, version integer,
                 "oldVersion" integer, "oldRevision" integer)`)
          .where(
            and(
              where,
              eq(records.scopeId, tableId),
              sql`${records.entityId} = v."entityId"`,
              sql`${records.version} = v."oldVersion"`,
              sql`${records.revision} = v."oldRevision"`,
            ),
          )
          .returning({ id: records.entityId });
        if (written.length !== updates.length) throw conflict();
      }
    },
  };
}

export function validateVariantColumns(
  catalog: VariantCatalog | null,
  definition: ReturnType<typeof resolveDefinition>,
) {
  if (!catalog) return;
  validateVariantCatalog(catalog, definition, ["open", "completed", "canceled"]);
}
