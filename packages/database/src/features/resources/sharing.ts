import { openRecordLevels } from "@substrate/contracts/access/capabilities";
import type { PermissionLevel } from "@substrate/contracts/access/levels";
import type { RecordTypesWith } from "@substrate/contracts/records";

import { requireOpenAccess } from "../../core/entities/archive";
import { permissionRepository } from "../../core/permissions/repository";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError } from "../../errors";
import { changeResourceAccess } from "../notifications/access-changes";
import { resolveRevokedAssignments } from "../tasks/lifecycle/assignment";

export type RevocationOptions = {
  expectedAccessVersion?: number;
  expectedArchivedTasks?: number;
  unassignTasks?: true;
};

type ShareableType = RecordTypesWith<"share", true>;
type AccessChange = {
  type: ShareableType | readonly ShareableType[];
  entityId: string;
  actorEntityId: string;
  level: PermissionLevel | null;
};

/** Direct sharing through the app and agent tools uses the same owner claim and effects. */
export function changeRecordAccess(
  context: RepositoryContext,
  input: AccessChange,
  options: RevocationOptions = {},
) {
  const { entityId, actorEntityId, level, type } = input;
  return context.transaction(async (ctx) => {
    const access = await ctx.requireStructuralAccess(entityId, openRecordLevels.manage, { type });
    requireOpenAccess(access);
    const revokingProject = access.entity.entityType === "project" && level === null;
    if (
      revokingProject &&
      (options.unassignTasks || options.expectedAccessVersion !== undefined) &&
      options.expectedAccessVersion !== access.entity.accessVersion
    )
      throw new ConflictError("Project access or assignments changed. Review access again.");
    const changed = await changeResourceAccess(ctx, access, {
      actorEntityId,
      level: level ?? undefined,
    });
    if (!revokingProject || !changed || (await ctx.actorCanAccess(actorEntityId, entityId, "view")))
      return;
    await resolveRevokedAssignments(
      ctx,
      entityId,
      actorEntityId,
      options.unassignTasks === true ? (options.expectedArchivedTasks ?? 0) : undefined,
    );
  });
}

export function resourcePermissionRepository(context: RepositoryContext) {
  return {
    ...permissionRepository(context, changeResourceAccess),
    change: (input: AccessChange) => changeRecordAccess(context, input),
  };
}
