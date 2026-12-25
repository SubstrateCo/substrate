import type { RowValues } from "@substrate/contracts/objects/fields";
import { recordHint } from "@substrate/contracts/realtime";

import type { ExtensionSchema } from "../../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../../core/repository-context";
import { editableRelation } from "./relation-fields";
import type { requireExtensionSource } from "./values";

export function extensionAudit(before: RowValues, after: RowValues, changedFields: string[]) {
  const snapshot = (values: RowValues) =>
    Object.fromEntries(changedFields.map((id) => [id, values[id] ?? null]));
  return { before: snapshot(before), after: snapshot(after) };
}

/** Only name an endpoint to its own readers. The write already checked both sets of targets. */
export function hintExtensionChanges(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  source: Awaited<ReturnType<typeof requireExtensionSource>>,
  { before, after }: ReturnType<typeof extensionAudit>,
) {
  const org = ctx.scope.organizationId;
  const { entityId } = source;
  ctx.effects.hint(recordHint(org, source, ["detail"]));
  const hinted = new Set([entityId]);
  for (const { definition } of schema.fields) {
    if (!Object.hasOwn(after, definition.id)) continue;
    const field = editableRelation(definition);
    if (!field) continue;
    ctx.effects.hint(recordHint(org, { entityId, entityType: schema.objectKey }, ["related"]));
    if (field.type !== "record") continue;
    for (const ids of [before[field.id], after[field.id]]) {
      if (!Array.isArray(ids)) continue;
      for (const id of ids) {
        if (hinted.has(id)) continue;
        hinted.add(id);
        ctx.effects.hint(
          recordHint(org, { entityId: id, entityType: field.targetObjectKey }, ["related"]),
        );
      }
    }
  }
}
