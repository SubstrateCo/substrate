import { recordTypes } from "@substrate/contracts/records";

import { changePermission } from "../../core/permissions/repository";
import type {
  AuthorizedAccess,
  PermissionLevel,
  RepositoryContext,
} from "../../core/repository-context";
import { recordActivity } from "../activity/activity";
import { notify } from "../notifications/effects";

/** Changes a container grant and tells only the affected person, in the same transaction. */
export async function changeResourceAccess(
  ctx: RepositoryContext,
  access: AuthorizedAccess<"owner">,
  input: { actorEntityId: string; level?: PermissionLevel },
  activity?: () => Promise<{ id: string }>,
) {
  const change = await changePermission(ctx, access, input);
  if (!change || !recordTypes[access.entity.entityType].share) return change;
  const event = activity
    ? await activity()
    : await recordActivity(
        ctx,
        {
          entityId: access.entity.entityId,
          action: change.after ? "shared" : "unshared",
          changedFields: ["sharing"],
          changes: { before: { level: change.before }, after: { level: change.after } },
        },
        access,
      );
  if (input.actorEntityId !== ctx.scope.actorEntityId) {
    let kind: "access_removed" | "access_granted" | "access_changed" = "access_changed";
    if (change.after === null) kind = "access_removed";
    else if (change.before === null) kind = "access_granted";
    await notify(
      ctx,
      [
        {
          kind,
          recipients: [{ actorEntityId: input.actorEntityId }],
        },
      ],
      { entityId: access.entity.entityId, eventKey: event.id },
    );
  }
  return change;
}
