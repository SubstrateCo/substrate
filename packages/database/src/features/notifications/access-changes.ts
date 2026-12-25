import { atLeast } from "@substrate/contracts/access/levels";
import { recordTypes } from "@substrate/contracts/records";

import { changePermission } from "../../core/permissions/repository";
import type {
  AuthorizedAccess,
  PermissionLevel,
  RepositoryContext,
} from "../../core/repository-context";
import { recordActivity } from "../activity/activity";
import { notify } from "./effects";

/** Changes a container grant and tells only the affected person, in the same transaction. */
export async function changeResourceAccess(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"owner">,
  input: { actorEntityId: string; level?: PermissionLevel },
  activity?: () => Promise<{ id: string }>,
) {
  const change = await changePermission(ctx, access, input);
  if (!change || !recordTypes[access.entity.entityType].share) return change;
  const baseline = access.entity.workspaceLevel;
  const effective = (level: PermissionLevel | null) =>
    baseline && !atLeast(level, baseline) ? baseline : level;
  const before = effective(change.before);
  const after = effective(change.after);
  const event = activity
    ? await activity()
    : await recordActivity(
        ctx,
        {
          entityId: access.entity.entityId,
          action: after ? "shared" : "unshared",
          changedFields: ["sharing"],
          changes: { before: { level: before }, after: { level: after } },
        },
        access,
      );
  if (before !== after && input.actorEntityId !== ctx.scope.actorEntityId) {
    let kind: "access_removed" | "access_granted" | "access_changed" = "access_changed";
    if (after === null) kind = "access_removed";
    else if (before === null) kind = "access_granted";
    await notify(
      ctx,
      [
        {
          kind,
          recipients: [{ actorEntityId: input.actorEntityId }],
        },
      ],
      { entityId: access.entity.entityId, eventKey: event.id },
      {
        activityId: event.id,
        actor: {
          organizationId: ctx.scope.organizationId,
          entityId: ctx.scope.actorEntityId,
        },
      },
    );
  }
  return change;
}
