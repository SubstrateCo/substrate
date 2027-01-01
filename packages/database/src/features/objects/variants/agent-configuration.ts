import { variantCatalog, type VariantCatalog } from "@substrate/contracts/objects/variants";
import {
  publishProjectTaskConfiguration,
  type PublishProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import {
  publishAgentProjectTaskConfiguration,
  readProjectTaskConfiguration,
  validateAgentProjectTaskConfiguration,
} from "../../projects/task-configuration";
import {
  authorizeVariantScope,
  readVariantCatalog,
  validateVariantCatalogPublication,
  publishAgentVariantCatalog,
  type VariantScope,
} from "./catalog";
import { isDeepStrictEqual } from "node:util";

export type AgentObjectConfigurationInput = VariantScope & {
  configuration:
    | PublishProjectTaskConfiguration
    | {
        expectedRevision: number;
        catalog: VariantCatalog;
      };
};

function withoutName<T extends { name: string }>(value: T) {
  const { name: _name, ...rest } = value;
  return rest;
}

function addsRequirements(before: readonly string[] = [], after: readonly string[] = []) {
  const existing = new Set(before);
  return after.some((id) => !existing.has(id));
}

function destructiveCatalog(before: VariantCatalog, after: VariantCatalog) {
  if (before.defaultVariantId !== undefined && before.defaultVariantId !== after.defaultVariantId)
    return true;
  for (const variant of before.variants) {
    const next = after.variants.find((item) => item.id === variant.id);
    if (!next || (!variant.retired && next.retired) || variant.lifecycleId !== next.lifecycleId)
      return true;
    for (const field of variant.fields) {
      const proposed = next.fields.find((item) => item.fieldId === field.fieldId);
      if (
        !proposed ||
        (!field.required && proposed.required) ||
        !isDeepStrictEqual(field.defaultValue, proposed.defaultValue)
      )
        return true;
    }
    if (
      next.fields.some(
        (field) => field.required && !variant.fields.some((item) => item.fieldId === field.fieldId),
      )
    )
      return true;
  }
  for (const lifecycle of before.lifecycles) {
    const next = after.lifecycles.find((item) => item.id === lifecycle.id);
    if (!next || lifecycle.initialStateId !== next.initialStateId) return true;
    for (const state of lifecycle.states) {
      const proposed = next.states.find((item) => item.id === state.id);
      if (!proposed) return true;
      const restrictsState =
        (!state.retired && proposed.retired) || (!state.terminal && proposed.terminal);
      if (
        state.category !== proposed.category ||
        restrictsState ||
        addsRequirements(state.requiredFieldIds, proposed.requiredFieldIds)
      )
        return true;
      for (const target of lifecycle.states) {
        if (state.terminal || target.retired || state.id === target.id) continue;
        const previousTransition = lifecycle.transitions?.find(
          (item) => item.from === state.id && item.to === target.id,
        );
        if (lifecycle.transitions !== undefined && !previousTransition) continue;
        const nextTransition = next.transitions?.find(
          (item) => item.from === state.id && item.to === target.id,
        );
        if (
          (next.transitions !== undefined && !nextTransition) ||
          addsRequirements(previousTransition?.requiredFieldIds, nextTransition?.requiredFieldIds)
        )
          return true;
      }
    }
  }
  return false;
}

/** Reads only through the existing workspace or container access boundary. */
export function readAgentObjectConfiguration(
  ctx: RepositoryContext,
  scope: VariantScope & { objectKey: "task" },
): ReturnType<typeof readProjectTaskConfiguration>;
export function readAgentObjectConfiguration(
  ctx: RepositoryContext,
  scope: VariantScope,
): Promise<
  | Awaited<ReturnType<typeof readProjectTaskConfiguration>>
  | { revision: number; catalog: VariantCatalog }
>;
export async function readAgentObjectConfiguration(ctx: RepositoryContext, scope: VariantScope) {
  const actor = await ctx.requireActiveActor();
  if (actor.type !== "agent") throw new AccessDeniedError();
  await authorizeVariantScope(ctx, scope);
  if (scope.objectKey === "table_row")
    return (
      (await readVariantCatalog(ctx, scope)) ?? {
        revision: 0,
        catalog: { variants: [], lifecycles: [] },
      }
    );
  return readProjectTaskConfiguration(ctx, scope.scopeId);
}

/** Read-only compatibility and risk preflight. Publication repeats it in its transaction. */
export async function planAgentObjectConfiguration(
  ctx: RepositoryContext,
  input: AgentObjectConfigurationInput,
) {
  return (await prepareAgentObjectConfiguration(ctx, input)).plan;
}

async function prepareAgentObjectConfiguration(
  ctx: RepositoryContext,
  input: AgentObjectConfigurationInput,
) {
  await authorizeVariantScope(ctx, input, true, true, false);
  const current = await readAgentObjectConfiguration(ctx, input);
  const parsed = variantCatalog.safeParse(input.configuration.catalog);
  if (!parsed.success) throw new ValidationError("Invalid variant catalog.");
  const revision = input.configuration.expectedRevision;
  if (!Number.isSafeInteger(revision) || revision < 0)
    throw new ValidationError("Invalid configuration revision.");
  if (revision !== current.revision)
    throw new ConflictError("Object configuration changed. Reload it and try again.");
  let destructive = destructiveCatalog(current.catalog, parsed.data);
  if (input.objectKey === "table_row") {
    await validateVariantCatalogPublication(ctx, input, revision, parsed.data);
    return { plan: { destructive, revision: current.revision }, configuration: undefined };
  }
  const task = publishProjectTaskConfiguration.safeParse(input.configuration);
  if (!task.success) throw new ValidationError("Invalid project task configuration.");
  await validateAgentProjectTaskConfiguration(ctx, input.scopeId, task.data);
  const previous = await readProjectTaskConfiguration(ctx, input.scopeId);
  for (const field of previous.fields) {
    const next = task.data.fields.find((item) => item.id === field.id);
    if (!next || !isDeepStrictEqual(withoutName(field), withoutName(next))) destructive = true;
  }
  for (const layout of previous.layouts) {
    const next = task.data.layouts.find((item) => item.id === layout.id);
    if (!next) {
      destructive = true;
      continue;
    }
    for (const section of layout.sections) {
      const proposed = next.sections.find((item) => item.id === section.id);
      if (!proposed || section.items.some((item) => !proposed.items.includes(item)))
        destructive = true;
    }
  }
  for (const [variantId, layoutId] of Object.entries(previous.layoutByVariant))
    if (task.data.layoutByVariant[variantId] !== layoutId) destructive = true;
  return { plan: { destructive, revision: current.revision }, configuration: task.data };
}

/** `approved` must come from verified server approval, never from agent input. */
export function publishAgentObjectConfiguration(
  ctx: RepositoryContext,
  input: AgentObjectConfigurationInput & { objectKey: "task" },
  approved?: boolean,
): ReturnType<typeof publishAgentProjectTaskConfiguration>;
export function publishAgentObjectConfiguration(
  ctx: RepositoryContext,
  input: AgentObjectConfigurationInput,
  approved?: boolean,
): Promise<
  | Awaited<ReturnType<typeof publishAgentProjectTaskConfiguration>>
  | { revision: number; catalog: VariantCatalog }
>;
export function publishAgentObjectConfiguration(
  ctx: RepositoryContext,
  input: AgentObjectConfigurationInput,
  approved = false,
) {
  return ctx.transaction(async (tx) => {
    // oxlint-disable-next-line no-unused-expressions -- The effects getter rejects read-only contexts.
    tx.effects;
    const { plan, configuration } = await prepareAgentObjectConfiguration(tx, input);
    if (plan.destructive && approved !== true) throw new AccessDeniedError();
    if (input.objectKey === "table_row")
      return publishAgentVariantCatalog(
        tx,
        input,
        input.configuration.expectedRevision,
        input.configuration.catalog,
      );
    if (!configuration) throw new ValidationError("Invalid project task configuration.");
    return publishAgentProjectTaskConfiguration(tx, input.scopeId, configuration);
  });
}
