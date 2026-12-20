import type { DatabaseExecutor } from "../../../core/executor";
import { agentObjectBindings } from "./object-bindings.schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

/** Deletion ends consent in the deleting transaction; restoring a record cannot renew it. */
export async function retireDeletedObjectDefinitions(
  db: DatabaseExecutor,
  organizationId: string,
  entityIds: string[],
) {
  if (!entityIds.length) return;
  await db
    .update(agentObjectBindings)
    .set({ disabledReason: "definition_deleted" })
    .where(
      and(
        eq(agentObjectBindings.organizationId, organizationId),
        inArray(agentObjectBindings.definitionEntityId, entityIds),
        isNull(agentObjectBindings.disabledReason),
      ),
    );
}
