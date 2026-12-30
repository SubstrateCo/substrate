import type {
  FieldAvailability,
  FieldAvailabilityInput,
} from "@substrate/contracts/objects/availability";

import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { isTableLookupField } from "./definitions";
import { readNativeMetadata } from "./discovery";

export async function readFieldAvailability(
  ctx: RepositoryContext,
  { objectKey, projectEntityId }: FieldAvailabilityInput,
): Promise<FieldAvailability> {
  if (projectEntityId) {
    if (objectKey !== "task") throw new ValidationError("Only tasks accept a project scope.");
    await ctx.requireAccess(projectEntityId, "view", { type: "project" });
  }
  const [metadata] = await readNativeMetadata(
    ctx,
    [objectKey],
    projectEntityId ? { objectKey: "task", scopeId: projectEntityId } : undefined,
  );
  if (!metadata) throw new AccessDeniedError();
  return {
    objectKey,
    schemaVersion: metadata.object.extensionRevision,
    fields: metadata.object.fields
      .filter((field) => field.operations.includes("read"))
      .map(({ id, operations }) => ({ id, operations })),
    lookupFields: metadata.object.fields
      .filter(isTableLookupField)
      .map(({ id, label }) => ({ id, label })),
  };
}
