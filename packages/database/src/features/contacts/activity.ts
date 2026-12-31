import type { RepositoryContext } from "../../core/repository-context";
import {
  recordActivities,
  type CheckedEntity,
  type NativeActivityInput,
} from "../activity/activity";

/** Contact and company profile changes also refresh related records. */
export function recordContactActivity(
  ctx: RepositoryContext,
  entity: CheckedEntity,
  change: Omit<NativeActivityInput, "entityId" | "variantChange" | "objectOnly">,
) {
  return recordActivities(ctx, [{ ...change, entityId: entity.entityId }], [entity], () => [
    "detail",
    "activity",
    "related",
  ]);
}
