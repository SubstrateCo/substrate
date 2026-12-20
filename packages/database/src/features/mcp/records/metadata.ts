import type { EntityType } from "@substrate/contracts/records";

import {
  extensionObjectKeys,
  type ExtensionObjectKey,
} from "../../../core/objects/extensions/definition";
import type { EntityAccess, RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { objectsRepository, type DiscoveredObject } from "../../objects";
import { readNativeMetadata } from "../../objects/discovery";
import { readScalarObjectExtensions } from "../../objects/extensions/repository";
import { dealVariantScope, type VariantScope } from "../../objects/variants/catalog";
import { readVariantMetadata } from "../../objects/variants/records";
import { projectRepository } from "../../projects/repository";

export async function creationMetadata(ctx: RepositoryContext, objectKey: ExtensionObjectKey) {
  const { object, extensions } = await objectsRepository(ctx).getWithScalarExtensions(objectKey);
  return { objects: [object], extensions };
}

/** Only called after the ordinary domain read has authorized the record and its app. */
export async function recordMetadata(ctx: RepositoryContext, entity: EntityAccess["entity"]) {
  const repository = objectsRepository(ctx);
  const objects: DiscoveredObject[] = [];
  const type: EntityType = entity.entityType;
  let variantScope: VariantScope | undefined;
  if (type === "task" || type === "project")
    variantScope = {
      objectKey: "task",
      scopeId: type === "project" ? entity.entityId : entity.accessEntityId,
    };
  else if (type === "deal") variantScope = dealVariantScope;
  else if (type === "table" || type === "table_row")
    variantScope = {
      objectKey: "table_row",
      scopeId: type === "table" ? entity.entityId : entity.accessEntityId,
    };
  let variantsConfigured = false;
  const native =
    type === "table" || type === "table_row"
      ? []
      : await readNativeMetadata(ctx, type === "project" ? [type, "task"] : [type], variantScope);
  if (type === "table" || type === "table_row") {
    const found = await repository.getWithVariantConfiguration({
      kind: "table",
      tableId: type === "table" ? entity.entityId : entity.accessEntityId,
    });
    objects.push(found.object);
    variantsConfigured = found.variantsConfigured;
  } else {
    objects.push(...native.map((entry) => entry.object));
    variantsConfigured = native.some((entry) => entry.variantsConfigured);
  }

  const objectKey = extensionObjectKeys.find((key) => key === type);
  let extensions;
  if (objectKey) {
    const catalog = native.find(
      ({ object }) => object.identity.kind === "builtin" && object.identity.key === objectKey,
    );
    if (!catalog?.extensionSchema) throw new AccessDeniedError();
    const record = await readScalarObjectExtensions(ctx, catalog.extensionSchema, entity.entityId);
    extensions = {
      ...catalog.extensions,
      version: record.version,
      values: record.values,
    };
  }

  let project;
  if (type === "project" || type === "task") {
    const projectId = type === "project" ? entity.entityId : entity.accessEntityId;
    const row = await projectRepository(ctx).get(projectId);
    const task = native.find(
      ({ object }) => object.identity.kind === "builtin" && object.identity.key === "task",
    );
    if (!task) throw new AccessDeniedError();
    project = { id: projectId, taskLabels: row.taskLabels, taskExtensions: task.extensions };
  }
  const variants =
    variantScope && variantsConfigured
      ? await readVariantMetadata(
          ctx,
          variantScope,
          type === "project" || type === "table" ? undefined : entity.entityId,
        )
      : undefined;
  return {
    objects,
    ...(extensions && { extensions }),
    ...(project && { project }),
    ...(variants && { variants }),
  };
}
