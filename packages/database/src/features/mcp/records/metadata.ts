import type { EntityType } from "@substrate/contracts/records";

import { enabledApps } from "../../../core/apps/access";
import { extensionObjectKeys } from "../../../core/objects/extensions/definition";
import type { EntityAccess, RepositoryContext } from "../../../core/repository-context";
import { ConflictError } from "../../../errors";
import { objectsRepository, type DiscoveredObject } from "../../objects";
import { readExtensionSchema } from "../../objects/extensions/catalog";
import { readObjectExtensions } from "../../objects/extensions/repository";
import { nativeObjectDefinition } from "../../objects/native";
import { projectRepository } from "../../projects/repository";

async function scalarExtensionSchema(
  ctx: RepositoryContext,
  objectKey: (typeof extensionObjectKeys)[number],
) {
  const schema = await readExtensionSchema(ctx, objectKey);
  return {
    schemaVersion: schema.revision,
    fields: schema.fields
      .map((field) => field.definition)
      .filter((field) => field.type !== "record" && field.type !== "actor"),
  };
}

export async function creationMetadata(
  ctx: RepositoryContext,
  objectKey: "company" | "contact" | "deal",
) {
  const { object, extensions } = await objectsRepository(ctx).getWithScalarExtensions(objectKey);
  return { objects: [object], extensions };
}

/** Only called after the ordinary domain read has authorized the record and its app. */
export async function recordMetadata(ctx: RepositoryContext, entity: EntityAccess["entity"]) {
  const repository = objectsRepository(ctx);
  const objects: DiscoveredObject[] = [];
  const type: EntityType = entity.entityType;
  if (type === "table" || type === "table_row") {
    objects.push(
      await repository.get({
        kind: "table",
        tableId: type === "table" ? entity.entityId : entity.accessEntityId,
      }),
    );
  } else if (nativeObjectDefinition(ctx.scope.organizationId, type, await enabledApps(ctx))) {
    objects.push(await repository.get({ kind: "builtin", key: type }));
  }

  const objectKey = extensionObjectKeys.find((key) => key === type);
  let extensions;
  if (objectKey) {
    const schema = await scalarExtensionSchema(ctx, objectKey);
    const record = await readObjectExtensions(ctx, {
      objectKey,
      entityId: entity.entityId,
      fieldIds: schema.fields.map((field) => field.id),
    });
    if (
      schema.schemaVersion !== record.schemaVersion ||
      objects[0]?.extensionRevision !== record.schemaVersion
    )
      throw new ConflictError("The extension schema changed. Read the record metadata again.");
    extensions = {
      ...schema,
      version: record.version,
      values: record.values,
    };
  }

  let project;
  if (type === "project" || type === "task") {
    const projectId = type === "project" ? entity.entityId : entity.accessEntityId;
    const row = await projectRepository(ctx).get(projectId);
    const task =
      type === "task" ? objects[0]! : await repository.get({ kind: "builtin", key: "task" });
    if (type === "project") objects.push(task);
    const taskExtensions =
      type === "task" && extensions
        ? { schemaVersion: extensions.schemaVersion, fields: extensions.fields }
        : await scalarExtensionSchema(ctx, "task");
    if (task.extensionRevision !== taskExtensions.schemaVersion)
      throw new ConflictError("The extension schema changed. Read the record metadata again.");
    project = { id: projectId, taskLabels: row.taskLabels, taskExtensions };
  }
  return { objects, ...(extensions && { extensions }), ...(project && { project }) };
}
