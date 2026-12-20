import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import { rowValues } from "@substrate/contracts/tables/input";

import type { ExtensionObjectKey } from "../../core/objects/extensions/definition";
import type { RepositoryContext } from "../../core/repository-context";
import { readExtensionSchema } from "../objects/extensions/catalog";
import {
  patchObjectExtensions,
  readScalarObjectExtensions,
} from "../objects/extensions/repository";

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

export async function writeScalarExtensions(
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
