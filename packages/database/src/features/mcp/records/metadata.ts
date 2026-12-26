import { isScalarField } from "@substrate/contracts/objects/fields";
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
import { type VariantScope } from "../../objects/variants/catalog";
import { readVariantMetadata } from "../../objects/variants/records";
import { projectRepository } from "../../projects/repository";
import { relationMetadata } from "./relation-metadata";

export async function creationMetadata(ctx: RepositoryContext, objectKey: ExtensionObjectKey) {
  const { object, extensions } = await objectsRepository(ctx).getWithScalarExtensions(objectKey);
  return { objects: [object], extensions };
}

/** Only called after the ordinary domain read has authorized the record and its app. */
export async function recordMetadata(ctx: RepositoryContext, entity: EntityAccess["entity"]) {
  const objects: DiscoveredObject[] = [];
  const type: EntityType = entity.entityType;
  let variantScope: VariantScope | undefined;
  if (type === "task" || type === "project")
    variantScope = {
      objectKey: "task",
      scopeId: type === "project" ? entity.entityId : entity.accessEntityId,
    };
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
    const found = await objectsRepository(ctx).getWithVariantConfiguration({
      kind: "table",
      tableId: type === "table" ? entity.entityId : entity.accessEntityId,
    });
    objects.push(found.object);
    variantsConfigured = found.variantsConfigured;
  } else variantsConfigured = native.some((entry) => entry.variantsConfigured);

  const objectKey = extensionObjectKeys.find((key) => key === type);
  let extensions;
  let relations;
  if (objectKey) {
    const catalog = native.find(
      ({ object }) => object.identity.kind === "builtin" && object.identity.key === objectKey,
    );
    if (!catalog?.extensionSchema) throw new AccessDeniedError();
    const record = await readScalarObjectExtensions(ctx, catalog.extensionSchema, entity.entityId);
    relations = await relationMetadata(
      ctx,
      catalog.extensionSchema,
      entity.entityId,
      record.version,
    );
    extensions = {
      ...catalog.extensions,
      version: record.version,
      values: record.values,
    };
  }

  const visible = new Set(relations?.fields.map((field) => field.id));
  for (const entry of native) {
    const scoped = new Set(
      entry.extensionSchema?.fields.flatMap(({ definition }) =>
        !isScalarField(definition) ? [definition.id] : [],
      ),
    );
    objects.push({
      ...entry.object,
      fields: entry.object.fields.filter((field) => {
        if (!scoped.has(field.id)) return true;
        if (entry.object.identity.kind !== "builtin" || entry.object.identity.key !== objectKey)
          return field.type !== "lookup";
        return visible.has(field.id);
      }),
    });
  }
  let project;
  if (type === "project" || type === "task") {
    const projectId = type === "project" ? entity.entityId : entity.accessEntityId;
    const row = await projectRepository(ctx).get(projectId);
    const task = native.find(
      ({ object }) => object.identity.kind === "builtin" && object.identity.key === "task",
    );
    if (!task) throw new AccessDeniedError();
    project = {
      id: projectId,
      taskLabels: row.taskLabels,
      taskExtensions: task.extensions,
    };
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
    ...(relations && { relations }),
    ...(project && { project }),
    ...(variants && { variants }),
  };
}
