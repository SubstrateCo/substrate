import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { columnDefinition } from "@substrate/contracts/objects/fields";
import {
  publishProjectTaskConfiguration as configurationInput,
  standardTaskConfiguration,
  type ProjectTaskConfiguration,
  type PublishProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";
import { taskLayoutItemValues } from "@substrate/contracts/tasks/layouts";

import { requireAppsEnabled } from "../../core/apps/access";
import {
  activeExtensionSchema,
  parseExtensionFields,
  validateExtensionRefresh,
  type ExtensionSchema,
} from "../../core/objects/extensions/definition";
import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import {
  provisionAgentProjectTaskFields,
  provisionExtensionFields,
  readExtensionSchema,
} from "../objects/extensions/catalog";
import {
  lookupTargets,
  validateLookupDefinitions,
  hiddenFieldIds,
} from "../objects/extensions/lookup-definitions";
import {
  editableRelation,
  relationColumn,
  requireRelationTarget,
} from "../objects/extensions/relation-fields";
import { scopedExtensionSchema } from "../objects/extensions/scope";
import {
  activeVariantCatalog,
  authorizeVariantScope,
  publishProjectTaskVariantCatalog,
  validateVariantCatalogPublication,
} from "../objects/variants/catalog";
import { objectVariantCatalogs } from "../objects/variants/schema";
import { workHint } from "../realtime/routing";
import { workspaceProjects } from "./schema";
import {
  activeTaskLayouts,
  hasNativeLayoutItem,
  storedTaskLayouts,
} from "./task-layout-availability";
import { and, eq, sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";

const owner = (projectEntityId: string) => `project-task:${projectEntityId}`;

async function load(ctx: RepositoryContext, id: string) {
  const projects = workspaceProjects(ctx.scope.organizationId);
  const [row] = await ctx.db
    .select({
      editor: projects.taskConfiguration,
      editorRevision: projects.taskConfigurationRevision,
      catalog: objectVariantCatalogs.catalog,
      catalogRevision: objectVariantCatalogs.revision,
      schemaRevision: objectExtensionSchemas.revision,
    })
    .from(projects)
    .leftJoin(
      objectExtensionSchemas,
      and(
        eq(objectExtensionSchemas.organizationId, projects.organizationId),
        eq(objectExtensionSchemas.objectKey, "task"),
      ),
    )
    .leftJoin(
      objectVariantCatalogs,
      and(
        eq(objectVariantCatalogs.organizationId, projects.organizationId),
        eq(objectVariantCatalogs.objectKey, "task"),
        eq(objectVariantCatalogs.scopeId, projects.entityId),
      ),
    )
    .where(and(eq(projects.organizationId, ctx.scope.organizationId), eq(projects.entityId, id)));
  if (!row) throw new AccessDeniedError();
  const schema = await readExtensionSchema(ctx, "task");
  if (schema.revision !== (row.schemaRevision ?? 0))
    throw new ConflictError("Task configuration changed. Reload it and try again.");
  const defaults = standardTaskConfiguration(id);
  const hidden = await hiddenFieldIds(ctx, scopedExtensionSchema(schema, id));
  const catalog = activeVariantCatalog(row.catalog ?? defaults.catalog, hidden);
  return {
    ...row,
    hidden,
    schema,
    catalog,
    layouts: row.editor?.layouts ?? defaults.layouts,
    // Revision zero selects the unmodified built-in layout, including on newly created projects.
    revision:
      row.editorRevision +
      (row.catalogRevision ?? 0) +
      schema.retiredFieldIds.filter(hasNativeLayoutItem).length,
  };
}

function scopedFields(schema: ExtensionSchema, catalog: ProjectTaskConfiguration["catalog"]) {
  const ids = new Set(
    catalog.variants.flatMap((variant) => variant.fields.map((field) => field.fieldId)),
  );
  return schema.fields.flatMap<ProjectTaskConfiguration["fields"][number]>(
    ({ definition: field }) => {
      if (!ids.has(field.id)) return [];
      if (field.type === "text" || field.type === "number")
        return [{ id: field.id, name: field.name, type: field.type }];
      if (field.type === "checkbox")
        return [{ id: field.id, name: field.name, type: "boolean" as const }];
      if (field.type === "lookup") return [field];
      const relation = editableRelation(field);
      if (!relation) return [];
      const { id, name, multiple } = relation;
      return relation.type === "actor"
        ? [{ id, name, multiple, type: "people" }]
        : [{ id, name, multiple, type: "relation", target: relation.targetObjectKey }];
    },
  );
}

export async function readProjectTaskConfiguration(
  ctx: RepositoryContext,
  projectEntityId: string,
): Promise<ProjectTaskConfiguration> {
  projectEntityId = projectEntityId.toLowerCase();
  await ctx.requireActiveActor();
  await requireAppsEnabled(ctx, requiredAppsForEntityType("task"));
  const access = await ctx.requireAccess(projectEntityId, "view", { type: "project" });
  const row = await load(ctx, projectEntityId);
  const { catalog, schema } = row;
  const visible = scopedExtensionSchema(schema, projectEntityId);
  const fields = scopedFields(visible, catalog);
  const targets = fields.some((field) => field.type === "relation")
    ? (await lookupTargets(ctx, visible, projectEntityId)).filter((target) =>
        fields.some((field) => field.id === target.referenceFieldId),
      )
    : [];
  const editor = row.editor ?? {
    layoutByVariant: Object.fromEntries(
      catalog.variants.map((variant) => [variant.id, row.layouts[0]!.id]),
    ),
    positions: {},
  };
  return {
    ...editor,
    layouts: activeTaskLayouts(row.layouts, row.hidden),
    catalog,
    revision: row.revision,
    catalogRevision: row.catalogRevision ?? 0,
    extensionSchemaVersion: schema.revision,
    fields,
    ...(targets.length && { lookupTargets: targets }),
    canEdit: recordCapabilities("project", {
      level: access.level,
      archived: !!(access.entity.archivedAt || access.container.archivedAt),
    }).canManageAccess,
  };
}

function validateProjectTaskConfiguration(
  input: PublishProjectTaskConfiguration,
  row: Awaited<ReturnType<typeof load>>,
) {
  if (input.expectedRevision !== row.revision)
    throw new ConflictError("Task configuration changed. Reload it and try again.");
  const retired = new Set(row.hidden.map((id) => id.toLowerCase()));
  if (
    input.fields.some(({ id }) => retired.has(id.toLowerCase())) ||
    input.catalog.variants.some((variant) =>
      variant.fields.some(({ fieldId }) => retired.has(fieldId.toLowerCase())),
    )
  )
    throw new ValidationError("Restore retired fields before editing them.");
  const unique = (ids: string[], label: string) => {
    if (new Set(ids).size !== ids.length) throw new ValidationError(`Duplicate ${label}.`);
  };
  unique(
    input.fields.map((field) => field.id),
    "field ID",
  );
  unique(
    input.layouts.map((layout) => layout.id),
    "layout ID",
  );
  if (!input.layouts.length || input.layouts.length > 100 || input.fields.length > 50)
    throw new ValidationError("Invalid configuration size.");
  const layouts = new Set(input.layouts.map((layout) => layout.id));
  const variants = new Set(input.catalog.variants.map((variant) => variant.id));
  const fields = new Set(input.fields.map((field) => field.id));
  const optional = new Set(
    input.fields.flatMap((field) =>
      field.type === "relation" || field.type === "people" || field.type === "lookup"
        ? [field.id]
        : [],
    ),
  );
  if (
    input.catalog.variants.some((variant) =>
      variant.fields.some(
        (item) => optional.has(item.fieldId) && (item.required || item.defaultValue !== undefined),
      ),
    ) ||
    input.catalog.lifecycles.some((lifecycle) =>
      [...lifecycle.states, ...(lifecycle.transitions ?? [])].some((item) =>
        item.requiredFieldIds?.some((id) => optional.has(id)),
      ),
    )
  )
    throw new ValidationError(
      "Relations, people and lookups must be optional and cannot have defaults.",
    );
  const mentioned = new Set(
    input.catalog.variants.flatMap((variant) => variant.fields.map((field) => field.fieldId)),
  );
  for (const id of fields)
    if (!mentioned.has(id)) throw new ValidationError("Custom fields must apply to a task type.");
  for (const [variantId, layoutId] of Object.entries(input.layoutByVariant))
    if (!variants.has(variantId) || !layouts.has(layoutId))
      throw new ValidationError("Unknown task type or layout assignment.");
  for (const variant of input.catalog.variants)
    if (!Object.hasOwn(input.layoutByVariant, variant.id))
      throw new ValidationError("Each task type needs a layout.");
  const nodes = new Set([
    ...variants,
    ...input.catalog.lifecycles.map((lifecycle) => lifecycle.id),
    ...input.catalog.lifecycles.flatMap((lifecycle) => lifecycle.states.map((state) => state.id)),
    ...layouts,
  ]);
  for (const id of Object.keys(input.positions))
    if (!nodes.has(id)) throw new ValidationError("Unknown editor node.");
  for (const layout of input.layouts) {
    unique(
      layout.sections.map((section) => section.id),
      "section ID",
    );
    const items = layout.sections.flatMap((section) => section.items);
    unique(items, "layout item");
    if (layout.sections.length > 100 || items.length > 100)
      throw new ValidationError("Invalid layout size.");
    for (const item of items)
      if (!taskLayoutItemValues.some((native) => native === item) && !fields.has(item))
        throw new ValidationError("Unknown layout field.");
  }
  return storedTaskLayouts(input.layouts, row.layouts, row.hidden);
}

async function provisionFields(
  ctx: RepositoryContext,
  id: string,
  input: PublishProjectTaskConfiguration,
  schema: ExtensionSchema,
  previous: ProjectTaskConfiguration["catalog"],
  agent = false,
  preflight = false,
) {
  const owned = owner(id);
  const definitions = new Map(schema.fields.map((field) => [field.definition.id, field]));
  const fields: ExtensionColumn[] = input.fields.map((field) => {
    const type = field.type === "boolean" ? "checkbox" : field.type;
    const before = definitions.get(field.id);
    if (field.type === "relation" || field.type === "people" || field.type === "lookup") {
      let proposed: ExtensionColumn;
      if (field.type === "lookup") proposed = field;
      else if (field.type === "relation")
        proposed = relationColumn({ ...field, type: "record", targetObjectKey: field.target });
      else proposed = relationColumn({ ...field, type: "actor" });
      if (!before) return proposed;
      const { reference: _reference, ...stored } = before.definition;
      if (!isDeepStrictEqual(stored, { ...proposed, name: stored.name }))
        throw new ValidationError("The reference target and cardinality cannot change.");
      return { ...before.definition, name: field.name };
    }
    if (before && before.definition.type !== type)
      throw new ValidationError("An existing field's type cannot change.");
    return before
      ? { ...before.definition, name: field.name }
      : columnDefinition.parse({ ...field, type });
  });
  let changed = false;
  for (const field of fields) {
    const before = definitions.get(field.id);
    if (!before) {
      const relation = editableRelation(field);
      if (relation) await requireRelationTarget(ctx, relation);
      changed = true;
      continue;
    }
    if (before.definition.type !== field.type)
      throw new ValidationError("An existing field's type cannot change.");
    if (before.definition.name !== field.name) {
      if (before.owner !== owned) throw new ValidationError("Another owner controls this field.");
      changed = true;
    }
    if (before.owner.startsWith("project-task:") && before.owner !== owned)
      throw new ValidationError("This field belongs to another project.");
  }
  const allowed = new Set(input.fields.map((field) => field.id));
  if (scopedFields(schema, previous).some((field) => !allowed.has(field.id)))
    throw new ValidationError("Removing saved task fields is not supported.");
  const scoped = new Set(
    previous.variants.flatMap((variant) => variant.fields.map((field) => field.fieldId)),
  );
  for (const variant of input.catalog.variants)
    for (const field of variant.fields) {
      const before = definitions.get(field.fieldId);
      if (before?.owner.startsWith("project-task:") && before.owner !== owned)
        throw new ValidationError("This field belongs to another project.");
      if (!before && !allowed.has(field.fieldId)) throw new ValidationError("Unknown task field.");
      if (before && before.owner !== owned && !scoped.has(field.fieldId))
        throw new ValidationError(
          "Scoping additional shared fields requires an explicit migration.",
        );
    }
  if (!changed) return schema;
  const active = activeExtensionSchema(schema);
  const provisioning = {
    objectKey: "task" as const,
    owner: owned,
    expectedSchemaVersion: schema.revision,
    fields: [
      ...fields.filter(
        (field) => !definitions.has(field.id) || definitions.get(field.id)!.owner === owned,
      ),
      // Keep definitions outside the editor's supported field types.
      ...active.fields
        .filter((field) => field.owner === owned && !allowed.has(field.definition.id))
        .map((field) => field.definition),
    ],
  };
  await ctx.requireOrganizationAdmin({ human: !agent });
  const proposedFields = parseExtensionFields(provisioning.fields);
  validateExtensionRefresh(active.fields, owned, proposedFields);
  const projected: ExtensionSchema = {
    ...schema,
    fields: [
      ...schema.fields.filter(
        (field) => field.owner !== owned || schema.retiredFieldIds.includes(field.definition.id),
      ),
      ...proposedFields.map((definition) => ({ owner: owned, definition })),
    ],
  };
  if (projected.fields.length > 50)
    throw new ValidationError("An object may have at most 50 extension fields.");
  if (preflight) {
    await validateLookupDefinitions(ctx, schema, owned, proposedFields);
    return projected;
  }
  return agent
    ? provisionAgentProjectTaskFields(ctx, id, provisioning)
    : provisionExtensionFields(ctx, provisioning);
}

/** Read-only agent preflight, including project fields and record-compatible catalog refreshes. */
export async function validateAgentProjectTaskConfiguration(
  ctx: RepositoryContext,
  projectEntityId: string,
  input: PublishProjectTaskConfiguration,
) {
  projectEntityId = projectEntityId.toLowerCase();
  const scope = { objectKey: "task" as const, scopeId: projectEntityId };
  await authorizeVariantScope(ctx, scope, true, true, false);
  const row = await load(ctx, projectEntityId);
  validateProjectTaskConfiguration(input, row);
  const schema = await provisionFields(
    ctx,
    projectEntityId,
    input,
    row.schema,
    row.catalog,
    true,
    true,
  );
  await validateVariantCatalogPublication(ctx, scope, row.catalogRevision ?? 0, input.catalog, {
    projectEditor: true,
    schema,
  });
}

export function publishProjectTaskConfiguration(
  ctx: RepositoryContext,
  projectEntityId: string,
  supplied: PublishProjectTaskConfiguration,
) {
  return publishConfiguration(ctx, projectEntityId, supplied);
}

/** Internal writer. Agent configuration publication owns approval classification. */
export function publishAgentProjectTaskConfiguration(
  ctx: RepositoryContext,
  projectEntityId: string,
  supplied: PublishProjectTaskConfiguration,
) {
  return publishConfiguration(ctx, projectEntityId, supplied, true);
}

function publishConfiguration(
  ctx: RepositoryContext,
  projectEntityId: string,
  supplied: PublishProjectTaskConfiguration,
  agent = false,
) {
  projectEntityId = projectEntityId.toLowerCase();
  return ctx.transaction(async (tx) => {
    void tx.effects;
    const actor = await tx.requireActiveActor();
    if (actor.type !== (agent ? "agent" : "human")) throw new AccessDeniedError();
    await requireAppsEnabled(tx, requiredAppsForEntityType("task"));
    const access = await tx.requireOpenRecord(projectEntityId, "manage", { type: "project" });
    await tx.claimRoot(access);
    const parsed = configurationInput.safeParse(supplied);
    if (!parsed.success) throw new ValidationError("Invalid project task configuration.");
    const input = parsed.data;
    const row = await load(tx, projectEntityId);
    const layouts = validateProjectTaskConfiguration(input, row);
    const schema = await provisionFields(
      tx,
      projectEntityId,
      input,
      row.schema,
      row.catalog,
      agent,
    );
    if (!isDeepStrictEqual(row.catalog, input.catalog))
      await publishProjectTaskVariantCatalog(
        tx,
        projectEntityId,
        row.catalogRevision ?? 0,
        input.catalog,
        agent,
      );
    const projects = workspaceProjects(tx.scope.organizationId);
    const [updated] = await tx.db
      .update(projects)
      .set({
        taskConfiguration: {
          layouts,
          layoutByVariant: input.layoutByVariant,
          positions: input.positions,
        },
        taskConfigurationRevision: sql`${projects.taskConfigurationRevision} + 1`,
      })
      .where(
        and(
          eq(projects.organizationId, tx.scope.organizationId),
          eq(projects.entityId, projectEntityId),
          eq(projects.taskConfigurationRevision, row.editorRevision),
          // Layout-only edits do not claim the extension schema through catalog publication.
          sql`coalesce((select ${objectExtensionSchemas.revision} from ${objectExtensionSchemas}
            where ${objectExtensionSchemas.organizationId} = ${tx.scope.organizationId}
              and ${objectExtensionSchemas.objectKey} = 'task'), 0) = ${schema.revision}`,
        ),
      )
      .returning({ id: projects.entityId });
    if (!updated) throw new ConflictError("Task configuration changed. Try again.");
    await tx.updateHeader(projectEntityId, {});
    tx.effects.hint(workHint(tx.scope.organizationId, projectEntityId));
    return readProjectTaskConfiguration(tx, projectEntityId);
  });
}
