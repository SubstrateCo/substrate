import { claimConnectionMail, finishConnectionMail } from "../../../core/connections/mail";
import { committedWrite } from "../../../core/effects";
import type { Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import * as connections from "./connections";

/** Connection invitations are the only external invitations sent by email. */
export async function claimSharingMail(
  db: DatabaseExecutor,
): Promise<Committed<Awaited<ReturnType<typeof claimConnectionMail>>>> {
  return { result: await claimConnectionMail(db), hints: [] };
}
export const finishSharingMail = committedWrite(finishConnectionMail);
const clearMembershipSharingWrite = committedWrite(connections.clearMembershipSharingInTransaction);
export function clearMembershipSharing(
  db: DatabaseExecutor,
  userId: string,
  organizationId: string,
) {
  return clearMembershipSharingWrite(db, userId, organizationId);
}
