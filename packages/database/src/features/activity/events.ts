import type { RepositoryContext } from "../../core/repository-context";
import { notify } from "../notifications/effects";

export async function notifyAssignment(
  context: RepositoryContext,
  entityId: string,
  recipient: string | null | undefined,
  eventKey: string,
) {
  if (!recipient || recipient === context.scope.actorEntityId) return;
  await notify(context, [{ kind: "assignment", recipients: [{ actorEntityId: recipient }] }], {
    entityId,
    eventKey,
  });
}
