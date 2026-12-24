import { isScalarField } from "@substrate/contracts/objects/fields";

import { extensionObjectKeys } from "../../core/objects/extensions/definition";
import type { EntityAccess, RepositoryContext } from "../../core/repository-context";
import { loadExtensionSchemas } from "../objects/extensions/catalog";
import { scopedExtensionSchema } from "../objects/extensions/scope";
import type { StoredActivity } from "./activity";
import { z } from "zod";

const auditFields = z.record(z.string(), z.unknown()).catch({});

/** The caller has authorized this record. Use its current container for the whole page. */
export async function filterExtensionHistory(
  ctx: RepositoryContext,
  entity: EntityAccess["entity"],
  items: StoredActivity[],
) {
  const key = extensionObjectKeys.find((key) => key === entity.entityType);
  if (!key) return;
  const edits = items.flatMap((item) => {
    if (!item.changes) return [];
    const before = Object.entries(auditFields.parse(item.changes.before));
    const after = Object.entries(auditFields.parse(item.changes.after));
    // Native audit keys such as "level" are independent of the extension catalog.
    if (![...before, ...after].some(([id]) => z.regexes.guid.test(id))) return [];
    return [{ item, before, after }];
  });
  if (!edits.length) return;
  const schemas = await loadExtensionSchemas(ctx, [key]);
  const schema = scopedExtensionSchema(schemas.get(key)!, entity.accessEntityId);
  // Current reference access never grants access to historical targets.
  const visible = new Set(
    schema.fields
      .filter(({ definition }) => isScalarField(definition))
      .map(({ definition }) => definition.id),
  );
  for (const { item, before, after } of edits) {
    const previous = before.filter(([id]) => visible.has(id));
    const next = after.filter(([id]) => visible.has(id));
    item.changes =
      previous.length || next.length
        ? { before: Object.fromEntries(previous), after: Object.fromEntries(next) }
        : null;
  }
}
