import {
  variantWrite,
  type VariantCatalog,
  type VariantWrite,
} from "@substrate/contracts/objects/variants";
import { mutateRows, type MutateRows } from "@substrate/contracts/tables/input";

import { validateVariantCatalog } from "../../core/objects/variants/rules";
import { ValidationError } from "../../errors";
import { objectVariantCatalogs } from "../objects/variants/schema";
import { resolveDefinition } from "./query/query";
import { sql } from "drizzle-orm";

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

/** The table claim already serializes schema and row writes; do not add a catalog read per row. */
export function tableVariantCatalog(organizationId: string, tableId: string) {
  return sql<VariantCatalog | null>`(SELECT ${objectVariantCatalogs.catalog}
    FROM ${objectVariantCatalogs}
    WHERE ${objectVariantCatalogs.organizationId} = ${organizationId}
      AND ${objectVariantCatalogs.objectKey} = 'table_row'
      AND ${objectVariantCatalogs.scopeId} = ${tableId}::uuid)`;
}

export function validateVariantColumns(
  catalog: VariantCatalog | null,
  definition: ReturnType<typeof resolveDefinition>,
) {
  if (!catalog) return;
  validateVariantCatalog(catalog, definition, ["open", "completed", "canceled"]);
}
