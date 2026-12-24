import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { fieldAvailabilityObject } from "@substrate/contracts/objects/fields";
import type { RelationValues } from "@substrate/contracts/objects/relations";

import { enabledApps } from "../../../core/apps/access";
import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../../core/repository-context";
import { ConflictError } from "../../../errors";
import { editableRelation } from "../../objects/extensions/relation-fields";
import { readRelations } from "../../objects/relations";

export async function relationMetadata(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  entityId: string,
  version: number,
): Promise<RelationValues | undefined> {
  if (!schema.fields.some(({ definition }) => editableRelation(definition))) return;
  const key = fieldAvailabilityObject.safeParse(schema.objectKey);
  if (!key.success) return;
  const row = await readRelations(ctx, { objectKey: key.data, entityId });
  if (row.schemaVersion !== schema.revision || row.version !== version)
    throw new ConflictError("The extension values changed. Read the record metadata again.");

  // Shared reads resolve permissions, human membership, variant scope and lookup targets.
  // Omit disabled target definitions and archived records from the agent's result.
  const enabled = await enabledApps(ctx);
  const hidden = new Set<string>();
  const ids = new Set<string>();
  for (const field of row.fields) {
    if (field.type !== "record") continue;
    if (requiredAppsForEntityType(field.targetObjectKey).some((app) => !enabled.includes(app))) {
      hidden.add(field.id);
      delete row.values[field.id];
      continue;
    }
    const items = row.values[field.id];
    if (Array.isArray(items)) for (const item of items) ids.add(item.entityId);
  }
  const archived = new Set<string>();
  const partial = new Set<string>();
  for (const { entity, container } of await ctx.requireAccessAll([...ids], "view"))
    if (entity.archivedAt || container.archivedAt) archived.add(entity.entityId);
  for (const [id, items] of Object.entries(row.values)) {
    if (!Array.isArray(items)) continue;
    const visible = items.filter((item) => !archived.has(item.entityId));
    if (visible.length === items.length) continue;
    partial.add(id);
    if (visible.length) row.values[id] = visible;
    else delete row.values[id];
  }
  row.fields = row.fields.filter((field) => {
    if (field.type !== "lookup") return !hidden.has(field.id);
    // Never guess which computed position belonged to an omitted target.
    const source = row.values[field.referenceFieldId];
    const lookup = row.values[field.id];
    const count = Array.isArray(source) ? source.length : 0;
    const aligned = lookup && !Array.isArray(lookup) && lookup.values.length <= count;
    if (hidden.has(field.referenceFieldId) || partial.has(field.referenceFieldId) || !aligned) {
      delete row.values[field.id];
      return false;
    }
    return true;
  });
  return row.fields.length ? row : undefined;
}
