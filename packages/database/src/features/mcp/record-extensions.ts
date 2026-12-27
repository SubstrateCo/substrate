import {
  mcpTools,
  type McpOutput,
  type ScalarExtensionWrite,
  type ServerToolName,
} from "@substrate/contracts/agent-tools/tools";
import type { JsonValue } from "@substrate/contracts/json";
import { isScalarField, rowValues } from "@substrate/contracts/objects/fields";

import type { ExtensionObjectKey } from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { readExtensionSchema } from "../objects/extensions/catalog";
import {
  patchObjectExtensions,
  readScalarObjectExtensions,
} from "../objects/extensions/repository";
import { scopedExtensionSchema } from "../objects/extensions/scope";

const extensionTools = {
  create_tasks: "task",
  update_tasks: "task",
  create_contacts: "contact",
  update_contacts: "contact",
  create_companies: "company",
  update_companies: "company",
} as const;

export function hasExtensionInput(tool: ServerToolName): tool is keyof typeof extensionTools {
  return Object.hasOwn(extensionTools, tool);
}

/** Dynamic field IDs cannot be checked by the static target paths. */
export async function requireScalarFields(
  ctx: RepositoryContext,
  tool: ServerToolName,
  input: JsonValue,
  receipt?: McpOutput<keyof typeof extensionTools>,
) {
  if (!hasExtensionInput(tool)) return;
  const batch = mcpTools[tool].input.parse(input);
  const items = "records" in batch ? batch.records : batch.updates;
  const compactIds = receipt && "recordIds" in receipt ? receipt.recordIds : undefined;
  if (receipt && (compactIds?.length ?? receipt.records.length) !== items.length)
    throw new AccessDeniedError();
  const checks = items.flatMap((item, index) => {
    const changes = "changes" in item ? item.changes : item;
    const saved = receipt?.records[index];
    const savedRecordId = saved?.recordId ?? compactIds?.[index];
    const ids = [
      ...Object.keys(changes.extensions?.set ?? {}),
      ...(changes.extensions?.clear ?? []),
      ...Object.keys(saved?.detail.extensions?.values ?? {}),
    ];
    if (!ids.length) return [];
    return [
      {
        recordId: savedRecordId ?? ("recordId" in item ? item.recordId : undefined),
        projectId: !receipt && "projectId" in changes ? changes.projectId : undefined,
        revision: changes.extensions?.expectedSchemaVersion,
        ids,
      },
    ];
  });
  if (!checks.length) return;
  const type = extensionTools[tool];
  const records = await ctx.requireAccessAll(
    checks.flatMap(({ recordId }) => (recordId ? [recordId] : [])),
    "view",
    { type },
  );
  const projects = checks.flatMap(({ projectId }) => (projectId ? [projectId] : []));
  if (projects.length) await ctx.requireAccessAll(projects, "view", { type: "project" });
  const schema = await readExtensionSchema(ctx, type);
  const scopes = new Map(records.map(({ entity }) => [entity.entityId, entity.accessEntityId]));
  for (const { recordId, projectId, revision, ids } of checks) {
    if (!receipt && revision !== schema.revision)
      throw new ConflictError("The extension schema changed. Read the record metadata again.");
    // Replay follows the current record even when the original project is still readable.
    const { fields } = scopedExtensionSchema(
      schema,
      projectId ?? (recordId && scopes.get(recordId)),
    );
    const visible = new Set(
      fields
        .filter(({ definition }) => isScalarField(definition))
        .map(({ definition }) => definition.id),
    );
    if (ids.every((id) => visible.has(id))) continue;
    if (receipt) throw new AccessDeniedError();
    throw new ValidationError(
      "Extensions accept only active scalar fields. Read the record metadata again.",
    );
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
