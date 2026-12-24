import { claimConnectionMail, finishConnectionMail } from "../../../core/connections/mail";
import { committedWrite } from "../../../core/effects";
import type { Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";

/** Connection invitations are the only external invitations sent by email. */
export async function claimSharingMail(
  db: DatabaseExecutor,
): Promise<Committed<Awaited<ReturnType<typeof claimConnectionMail>>>> {
  return { result: await claimConnectionMail(db), hints: [] };
}
export const finishSharingMail = committedWrite(finishConnectionMail);
