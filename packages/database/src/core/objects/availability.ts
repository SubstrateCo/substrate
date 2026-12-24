import { ConflictError } from "../../errors";
import type { RepositoryContext } from "../repository-context";
import { objectExtensionSchemas } from "./extensions/schema";
import type { WorkspaceObject } from "./storage/migrations/plan";
import { and, eq, sql, type SQL } from "drizzle-orm";

function scope(organizationId: string | SQL, objectKey: WorkspaceObject) {
  return and(
    eq(objectExtensionSchemas.organizationId, organizationId),
    eq(objectExtensionSchemas.objectKey, objectKey),
  );
}

/** Keep the availability check in the same snapshot as the profile or search. */
export function fieldActive(organizationId: string | SQL, objectKey: WorkspaceObject, id: string) {
  return sql`not exists (select 1 from ${objectExtensionSchemas} where ${scope(organizationId, objectKey)}
    and ${id} = any(${objectExtensionSchemas.retiredFieldIds}))`;
}

export async function requireActiveFields(
  ctx: RepositoryContext,
  objectKey: WorkspaceObject,
  fields: Record<string, string | readonly string[] | null | undefined>,
) {
  const ids = Object.keys(fields).filter((id) => fields[id] !== undefined);
  if (!ids.length) return;
  const [schema] = await ctx.db
    .select({ retired: objectExtensionSchemas.retiredFieldIds })
    .from(objectExtensionSchemas)
    .where(scope(ctx.scope.organizationId, objectKey));
  if (schema && ids.some((id) => schema.retired.includes(id)))
    throw new ConflictError("A field was retired. Reload the record and try again.");
}
