import type { PermissionLevel } from "@substrate/contracts/access/levels";
import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";

import { requireOpenAccess } from "../../core/entities/archive";
import { displayTitleOf } from "../../core/entities/header";
import type { RepositoryContext } from "../../core/repository-context";

type Minimum = Exclude<PermissionLevel, "comment">;

export async function requireContextTarget<Level extends Minimum = "view">(
  context: RepositoryContext,
  entityId: string,
  // SAFETY: Level defaults to "view", so the omitted argument is "view".
  minimum: Level = "view" as Level,
) {
  const access = await context.requireAccess(entityId, minimum, { type: contextEntityTypes });
  if (minimum !== "view") requireOpenAccess(access);
  const { entity, container, level } = access;
  return {
    entityId: entity.entityId,
    // SAFETY: requireAccess above filtered entity.entityType to contextEntityTypes.
    entityType: entity.entityType as ContextEntityType,
    title: displayTitleOf(entity),
    accessEntityId: entity.accessEntityId,
    updatedAt: entity.updatedAt,
    level,
    entity,
    container,
  };
}
