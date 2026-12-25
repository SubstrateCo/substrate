import { appIds } from "@substrate/contracts/apps";
import type {
  FieldAvailabilityInput,
  FieldManagement,
} from "@substrate/contracts/objects/availability";
import { fieldDeletionPolicy } from "@substrate/contracts/objects/fields";

import type { ObjectDefinition } from "../../core/objects";
import type { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { readExtensionSchema } from "./extensions/catalog";
import { lookupTargets, visibleLookupSchema } from "./extensions/lookup-definitions";
import { nativeObjectDefinition } from "./native";
import { authorizeVariantScope } from "./variants/catalog";

/** These native bindings stay installed while their values are unavailable. */
const retirableFields: Record<FieldAvailabilityInput["objectKey"], readonly string[]> = {
  task: ["description", "priority", "dueDate"],
  project: ["description"],
  contact: ["notes"],
  company: ["summary", "website", "domain"],
  contact_interaction: [],
};

/** Use the same authorized catalog for display and resolving untrusted mutation targets. */
export async function loadFieldManagement(
  ctx: RepositoryContext,
  { objectKey, projectEntityId }: FieldAvailabilityInput,
  claim: boolean,
) {
  await ctx.requireOrganizationAdmin({ human: true });
  if (projectEntityId !== undefined) {
    if (objectKey !== "task") throw new ValidationError("Only tasks accept a project scope.");
    await authorizeVariantScope(ctx, { objectKey, scopeId: projectEntityId }, true, false, claim);
  }
  const schema = await readExtensionSchema(ctx, objectKey);
  const native: ObjectDefinition | undefined = nativeObjectDefinition(
    ctx.scope.organizationId,
    objectKey,
    appIds,
  );
  if (!native) throw new ValidationError("Unknown object.");
  const fields: FieldManagement["fields"] = [];
  const retired = new Set(schema.retiredFieldIds);
  if (!projectEntityId) {
    for (const [id, field] of Object.entries(native.fields)) {
      if (
        field.protected ||
        fieldDeletionPolicy(native, id).requiredForIdentity ||
        !retirableFields[objectKey].includes(id)
      )
        continue;
      fields.push({ id, label: field.label, kind: "native", retired: retired.has(id) });
    }
  }
  const owner = projectEntityId ? `project-task:${projectEntityId}` : "workspace";
  const managed = await visibleLookupSchema(ctx, {
    ...schema,
    fields: schema.fields.filter((field) => field.owner === owner || field.owner === "workspace"),
  });
  for (const field of managed.fields) {
    const { id, name } = field.definition;
    if (field.owner !== owner || Object.hasOwn(native.fields, id)) continue;
    fields.push({ id, label: name, kind: "extension", retired: retired.has(id) });
  }
  return { schema, fields };
}

export async function readFieldManagement(
  ctx: RepositoryContext,
  input: FieldAvailabilityInput,
): Promise<FieldManagement> {
  const { schema, fields } = await loadFieldManagement(ctx, input, false);
  const targets = schema.fields.some((item) => item.definition.type === "record")
    ? await lookupTargets(ctx, schema, input.projectEntityId)
    : [];
  return {
    objectKey: input.objectKey,
    schemaVersion: schema.revision,
    fields,
    ...(targets.length && { lookupTargets: targets }),
  };
}
