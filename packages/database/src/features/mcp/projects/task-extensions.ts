import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { rowValues } from "@substrate/contracts/tables/input";

import { requireOpenAccess } from "../../../core/entities/archive";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { readExtensionSchema } from "../../objects/extensions/catalog";
import { patchObjectExtensions } from "../../objects/extensions/repository";

export async function writeTaskExtensions(
  ctx: RepositoryContext,
  entityId: string,
  input: NonNullable<McpInput<"create_task">["extensions"]>,
) {
  const access = await ctx.requireStructuralAccess(entityId, "edit", { type: "task" });
  requireOpenAccess(access);
  const schema = await readExtensionSchema(ctx, "task");
  const scalarIds = new Set(
    schema.fields
      .filter(({ definition }) => definition.type !== "record" && definition.type !== "actor")
      .map(({ definition }) => definition.id),
  );
  for (const id of [...Object.keys(input.set ?? {}), ...(input.clear ?? [])]) {
    if (!scalarIds.has(id))
      throw new ValidationError(
        "Task extensions accept only existing scalar field IDs. Use native task fields for assignments.",
      );
  }
  const result = await patchObjectExtensions(ctx, { ...input, objectKey: "task", entityId });
  return {
    schemaVersion: result.schemaVersion,
    version: result.version,
    values: rowValues.parse(
      Object.fromEntries(Object.entries(result.values).filter(([id]) => scalarIds.has(id))),
    ),
  };
}
