import type { McpOutput, ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import { rowValues } from "@substrate/contracts/objects/fields";

import type { ExtensionObjectKey } from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { readExtensionSchema } from "../objects/extensions/catalog";
import {
  patchObjectExtensions,
  readScalarObjectExtensions,
} from "../objects/extensions/repository";
import { scopedExtensionSchema } from "../objects/extensions/scope";

/** A task can move while the caller keeps access to both projects. Check every cached cell. */
export async function requireTaskExtensionReplay(
  ctx: RepositoryContext,
  result: McpOutput<"create_tasks" | "update_tasks">,
) {
  const cached = result.records.flatMap(({ recordId, detail }) => {
    const ids = Object.keys(detail.extensions?.values ?? {});
    return ids.length ? [{ recordId, ids }] : [];
  });
  if (!cached.length) return;
  const schema = await readExtensionSchema(ctx, "task");
  const tasks = await ctx.requireAccessAll(
    cached.map(({ recordId }) => recordId),
    "view",
    { type: "task" },
  );
  const scopes = new Map(tasks.map(({ entity }) => [entity.entityId, entity.accessEntityId]));
  for (const { recordId, ids } of cached) {
    const { fields } = scopedExtensionSchema(schema, scopes.get(recordId));
    const visible = new Set(
      fields
        .filter(({ definition }) => definition.type !== "record" && definition.type !== "actor")
        .map(({ definition }) => definition.id),
    );
    if (ids.some((id) => !visible.has(id))) throw new AccessDeniedError();
  }
}

export async function readScalarExtensions(
  ctx: RepositoryContext,
  objectKey: ExtensionObjectKey,
  entityId: string,
) {
  const result = await readScalarObjectExtensions(
    ctx,
    await readExtensionSchema(ctx, objectKey),
    entityId,
  );
  return { ...result, values: rowValues.parse(result.values) };
}

async function writeScalarExtensions(
  ctx: RepositoryContext,
  objectKey: ExtensionObjectKey,
  entityId: string,
  input: ScalarExtensionWrite,
) {
  const result = await patchObjectExtensions(
    ctx,
    { ...input, objectKey, entityId },
    { scalarOnly: true },
  );
  return {
    schemaVersion: result.schemaVersion,
    version: result.version,
    values: rowValues.parse(result.values),
  };
}

export function withRecordExtensions<
  Input extends { extensions?: ScalarExtensionWrite },
  Result extends { record: { entityId: string } },
>(ctx: RepositoryContext, objectKey: ExtensionObjectKey, write: (input: Input) => Promise<Result>) {
  return async (input: Input) => {
    const { extensions } = input;
    const native = { ...input };
    delete native.extensions;
    const result = await write(native);
    if (!extensions) return result;
    return {
      ...result,
      extensions: await writeScalarExtensions(ctx, objectKey, result.record.entityId, extensions),
    };
  };
}
