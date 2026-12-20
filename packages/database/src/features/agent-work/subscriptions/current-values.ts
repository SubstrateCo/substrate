import { variantObjectKeys } from "@substrate/contracts/records";

import { objectField, type ObjectRecord } from "../../../core/objects";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { crmDealsRepository } from "../../crm/deals/deals";
import { readObjectExtensions } from "../../objects/extensions/repository";
import { tablesRepository } from "../../tables/repository";
import { taskRepository } from "../../tasks/repository";
import type { ValueCondition } from "./object-conditions";
import { normalizeWorkflowCondition, objectDefinition } from "./object-definitions";

/** Called after event readability checks; domain readers still authorize each live record. */
export async function filterCurrentValues(
  reader: RepositoryContext,
  definitionId: string,
  conditions: readonly ValueCondition[],
  hits: { entityId: string }[],
): Promise<Set<string>> {
  const current = conditions.filter((condition) => condition.operator === "current_equals");
  const ids = new Set(hits.map((hit) => hit.entityId));
  if (!current.length || !ids.size) return ids;
  const definition = await objectDefinition(reader, definitionId);
  if (!definition) return new Set();
  const normalized = current.map((condition) => normalizeWorkflowCondition(definition, condition));
  const extensionIds = normalized.flatMap((condition) =>
    objectField(definition.object, condition.fieldId, "read").binding.partition === "extensions"
      ? [condition.fieldId]
      : [],
  );
  const needsNative = extensionIds.length !== normalized.length;
  const matching = new Set<string>();
  // Deduplicate subjects and keep live reads serial so a large event batch cannot fan out queries.
  for (const entityId of ids) {
    try {
      let values: ObjectRecord;
      let native: ObjectRecord = {};
      if (definition.entityId) {
        values = (await tablesRepository(reader).getRow(definition.entityId, entityId)).values;
      } else {
        const objectKey = variantObjectKeys.find((key) => key === definitionId);
        if (!objectKey || objectKey === "table_row")
          throw new ValidationError("Current conditions require a variant-capable definition.");
        if (needsNative)
          native =
            objectKey === "task"
              ? await taskRepository(reader).get(entityId)
              : (await crmDealsRepository(reader).getDeal(entityId)).deal;
        values = extensionIds.length
          ? (
              await readObjectExtensions(reader, {
                objectKey,
                entityId,
                fieldIds: extensionIds,
              })
            ).values
          : {};
      }
      const matches = normalized.every((condition) => {
        const field = objectField(definition.object, condition.fieldId, "read");
        const dynamic = definition.entityId || field.binding.partition === "extensions";
        const value = dynamic ? (values[condition.fieldId] ?? null) : field.binding.read(native);
        // Missing native fields are not cleared values. Dynamic omissions are known empty cells.
        if (value === undefined) return false;
        return (value === null ? null : field.codec.parse(value)) === condition.value;
      });
      if (matches) matching.add(entityId);
    } catch (error) {
      if (!(error instanceof AccessDeniedError)) throw error;
    }
  }
  return matching;
}
