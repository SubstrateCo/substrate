import { ConflictError } from "../../errors";
import { objectExtensionSchemas } from "../objects/extensions/schema";
import type { RepositoryContext } from "../repository-context";
import { and, eq, sql } from "drizzle-orm";

type DirectoryObject = "contact" | "company";

function scope(organizationId: string, objectKey: DirectoryObject) {
  return and(
    eq(objectExtensionSchemas.organizationId, organizationId),
    eq(objectExtensionSchemas.objectKey, objectKey),
  );
}

/** Keep the availability check in the same snapshot as the profile or search. */
export function fieldActive(organizationId: string, objectKey: DirectoryObject, id: string) {
  return sql`not exists (select 1 from ${objectExtensionSchemas} where ${scope(organizationId, objectKey)}
    and ${id} = any(${objectExtensionSchemas.retiredFieldIds}))`;
}

export async function requireActiveFields(
  ctx: RepositoryContext,
  objectKey: DirectoryObject,
  fields: Record<string, string | null | undefined>,
) {
  const ids = Object.keys(fields).filter((id) => fields[id] !== undefined);
  if (!ids.length) return;
  const [schema] = await ctx.db
    .select({ retired: objectExtensionSchemas.retiredFieldIds })
    .from(objectExtensionSchemas)
    .where(scope(ctx.scope.organizationId, objectKey))
    .for("share");
  if (schema && ids.some((id) => schema.retired.includes(id)))
    throw new ConflictError("A field was retired. Reload the record and try again.");
}
