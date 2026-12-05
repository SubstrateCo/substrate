import {
  acceptConnectionInvitation,
  declineConnectionInvitation,
  readConnectionInvitation,
} from "../../../core/connections/invitations";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError } from "../../../errors";

/** Organization connection invitations are the only invitations a person answers. */
export async function readSharingInvitation(db: DatabaseExecutor, userId: string, id: string) {
  const invitation = await readConnectionInvitation(db, userId, id);
  if (!invitation) throw new AccessDeniedError();
  return invitation;
}

export const declineSharingInvitation = declineConnectionInvitation;

export function invitationOperations(db: DatabaseExecutor, scope: SessionIdentity) {
  return {
    accept: (id: string) => acceptConnectionInvitation(db, scope, id),
    decline: (id: string) => declineConnectionInvitation(db, scope.userId, id),
  };
}
