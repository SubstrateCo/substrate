import type { LookupField } from "@substrate/contracts/objects/fields";
import type { LookupTargets } from "@substrate/contracts/objects/relations";

import { enabledApps } from "../../../core/apps/access";
import type { ObjectField, ObjectFields } from "../../../core/objects/api";
import {
  mergeObjectExtensions,
  type ExtensionSchema,
} from "../../../core/objects/extensions/definition";
import type { ExtensionColumn } from "../../../core/objects/extensions/types";
import {
  isWorkspaceObject,
  type WorkspaceObject,
} from "../../../core/objects/storage/migrations/plan";
import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { nativeObjectDefinition } from "../native";
import { loadExtensionSchemas, readExtensionSchema } from "./catalog";
import { scopedExtensionSchema } from "./scope";

export function projectOwner(owner: string) {
  return owner.startsWith("project-task:") ? owner.slice("project-task:".length) : undefined;
}

interface LookupBinding {
  lookup: LookupField;
  projectId?: string;
  target: WorkspaceObject;
  field: ObjectField;
}

function referenceTarget(relation: ExtensionColumn) {
  if (
    relation.type !== "record" ||
    relation.types.length !== 1 ||
    relation.reference?.target.type === "table"
  )
    return;
  const target = relation.types[0]!;
  if (isWorkspaceObject(target)) return target;
}

function eligible(field: ObjectField) {
  return (
    field.operations.includes("read") &&
    field.cardinality === "one" &&
    !field.reference &&
    ["text", "number", "checkbox", "date", "datetime", "select", "url"].includes(field.type)
  );
}

async function targetFields(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  targets: WorkspaceObject[],
) {
  const enabled = await enabledApps(ctx);
  const schemas = await loadExtensionSchemas(
    ctx,
    targets.filter((key) => key !== schema.objectKey),
  );
  schemas.set(schema.objectKey, schema);
  const byScope = new Map<string, ObjectFields>();
  return (target: WorkspaceObject, projectId?: string): ObjectFields => {
    const key = `${target}:${projectId ?? ""}`;
    const saved = byScope.get(key);
    if (saved) return saved;
    const native = nativeObjectDefinition(schema.organizationId, target, enabled);
    if (!native) return {};
    const scoped = scopedExtensionSchema(schemas.get(target)!, projectId);
    const { fields } = mergeObjectExtensions(native, scoped);
    const scalars = Object.fromEntries(
      Object.entries(fields).filter(([, field]) => eligible(field)),
    );
    byScope.set(key, scalars);
    return scalars;
  };
}

/** Editor metadata: never trust the caller's cached definitions or project membership. */
export async function lookupTargets(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  projectEntityId?: string,
): Promise<LookupTargets> {
  if (schema.organizationId !== ctx.scope.organizationId) throw new AccessDeniedError();
  if (!isWorkspaceObject(schema.objectKey)) return [];
  if (projectEntityId !== undefined) {
    if (schema.objectKey !== "task")
      throw new ValidationError("Only tasks accept a project scope.");
    await ctx.requireAccess(projectEntityId, "view", { type: "project" });
  }
  const current = scopedExtensionSchema(
    await readExtensionSchema(ctx, schema.objectKey),
    projectEntityId,
  );
  const requested = new Set(schema.fields.map(({ definition }) => definition.id));
  const relations = current.fields.flatMap(({ definition }) => {
    if (!requested.has(definition.id)) return [];
    const target = referenceTarget(definition);
    return target ? [{ referenceFieldId: definition.id, target }] : [];
  });
  if (!relations.length) return [];
  const getFields = await targetFields(ctx, current, [
    ...new Set(relations.map(({ target }) => target)),
  ]);
  return relations.flatMap(({ referenceFieldId, target }) => {
    const fields = Object.entries(getFields(target, projectEntityId)).map(([id, field]) => ({
      id,
      label: field.label,
    }));
    return fields.length ? [{ referenceFieldId, fields }] : [];
  });
}

/** Resolve only direct scalar bindings. Reference fields and other lookups cannot form chains. */
export async function lookupBindings(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  ids: readonly string[],
) {
  const bindings: LookupBinding[] = [];
  if (schema.organizationId !== ctx.scope.organizationId || !isWorkspaceObject(schema.objectKey))
    return bindings;
  const candidates = schema.fields.flatMap(({ owner, definition }) => {
    if (definition.type !== "lookup" || !ids.includes(definition.id)) return [];
    const projectId = projectOwner(owner);
    const relation = scopedExtensionSchema(schema, projectId).fields.find(
      (item) => item.definition.id === definition.referenceFieldId,
    )?.definition;
    const target = relation && referenceTarget(relation);
    if (!target) return [];
    return [{ lookup: definition, projectId, target }];
  });
  if (!candidates.length) return bindings;
  const targets = [...new Set(candidates.map(({ target }) => target))];
  const getFields = await targetFields(ctx, schema, targets);
  for (const item of candidates) {
    const fields = getFields(item.target, item.projectId);
    const id = item.lookup.targetFieldId;
    if (Object.hasOwn(fields, id)) bindings.push({ ...item, field: fields[id]! });
  }
  return bindings;
}

export async function validateLookupDefinitions(
  ctx: RepositoryContext,
  schema: ExtensionSchema,
  owner: string,
  proposed: ExtensionColumn[],
) {
  // Owner refreshes include unchanged lookups even while a dependency is retired.
  const existing = new Set(schema.fields.map(({ definition }) => definition.id));
  const ids = proposed.flatMap((field) =>
    field.type === "lookup" && !existing.has(field.id) ? [field.id] : [],
  );
  if (!ids.length) return;
  const projectId = projectOwner(owner);
  if (projectId !== undefined) {
    if (schema.objectKey !== "task") throw new ValidationError("Invalid lookup scope.");
    await ctx.requireAccess(projectId, "owner", { type: "project" });
  }
  const fields = [
    ...schema.fields.filter((item) => item.owner !== owner),
    ...proposed.map((definition) => ({ owner, definition })),
  ];
  const valid = await lookupBindings(ctx, { ...schema, fields }, ids);
  if (valid.length !== ids.length)
    throw new ValidationError("Choose an available record field and a readable scalar field.");
}

async function unavailableLookups(ctx: RepositoryContext, schema: ExtensionSchema) {
  const ids = schema.fields
    .filter(({ definition }) => definition.type === "lookup")
    .map(({ definition }) => definition.id);
  if (!ids.length) return [];
  const visible = new Set((await lookupBindings(ctx, schema, ids)).map(({ lookup }) => lookup.id));
  return ids.filter((id) => !visible.has(id));
}

/** Omit unavailable memberships and placements without retiring the lookup itself. */
export async function hiddenFieldIds(ctx: RepositoryContext, schema: ExtensionSchema) {
  return [...schema.retiredFieldIds, ...(await unavailableLookups(ctx, schema))];
}

/** Keep unavailable dependency IDs and labels out of discovery and management responses. */
export async function visibleLookupSchema<T extends ExtensionSchema>(
  ctx: RepositoryContext,
  schema: T,
): Promise<T> {
  const hidden = await unavailableLookups(ctx, schema);
  if (!hidden.length) return schema;
  return {
    ...schema,
    fields: schema.fields.filter(({ definition }) => !hidden.includes(definition.id)),
  };
}
