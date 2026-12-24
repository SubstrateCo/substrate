import { companyObject } from "../../core/contacts/objects";
import { companyHeader } from "../../core/contacts/record";
import { workspaceContacts } from "../../core/contacts/workspace";
import { headerOn } from "../../core/entities/header";
import {
  objectField,
  objectProjection,
  compileObjectPredicate,
  type ObjectPredicate,
} from "../../core/objects";
import { mergeObjectExtensions } from "../../core/objects/extensions/definition";
import { pageSize, type RepositoryContext } from "../../core/repository-context";
import { ConflictError, ValidationError } from "../../errors";
import { readExtensionSchema } from "../objects/extensions/catalog";
import { companyPageWhere } from "./company-queries";
import { asc, sql } from "drizzle-orm";

/** Internal scalar read composition. Native commands and the extension writer still own mutations. */
export async function queryCompanyObjects(
  ctx: RepositoryContext,
  input: {
    expectedSchemaVersion: number;
    fieldIds: string[];
    filters?: ObjectPredicate[];
    afterEntityId?: string;
    limit?: number;
  },
) {
  const schema = await readExtensionSchema(ctx, "company");
  if (schema.revision !== input.expectedSchemaVersion)
    throw new ConflictError("The extension schema changed. Reload it and try again.");
  if (!input.fieldIds.length || new Set(input.fieldIds).size !== input.fieldIds.length)
    throw new ValidationError("Select each company field once.");
  const definition = mergeObjectExtensions(companyObject(ctx.scope.organizationId), schema);
  for (const id of input.fieldIds) {
    if (objectField(definition, id, "read").type === "record")
      throw new ValidationError("Use the extension reader to hydrate relation fields.");
  }
  const projection = objectProjection(definition, input.fieldIds);
  const selection = Object.fromEntries(
    Object.entries(projection).map(([id, expression]) => [id, sql`${expression}`]),
  );
  const limit = pageSize(input.limit);
  const { companies } = workspaceContacts(ctx.scope.organizationId);
  const rows = await ctx.db
    .select({
      entityId: companies.entityId,
      extensionVersion: sql<number>`${companies}.extension_version`,
      values: selection,
    })
    .from(companies)
    .innerJoin(companyHeader, headerOn(companyHeader, companies))
    .where(
      companyPageWhere(
        ctx,
        input.afterEntityId,
        (input.filters ?? []).map((filter) => compileObjectPredicate(definition, filter)),
      ),
    )
    .orderBy(asc(companies.entityId))
    .limit(limit + 1);
  const more = rows.length > limit;
  const records = rows.slice(0, limit);
  return {
    schemaVersion: schema.revision,
    records,
    afterEntityId: more ? records.at(-1)!.entityId : null,
  };
}
