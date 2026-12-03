import { claimConnectionMail, finishConnectionMail } from "../../../core/connections/mail";
import { connectionInvitations } from "../../../core/connections/schema";
import { committedWrite } from "../../../core/effects";
import type { Committed } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import * as connections from "./connections";
import * as mail from "./mail";
import { eq } from "drizzle-orm";

export async function claimSharingMail(
  db: DatabaseExecutor,
): Promise<
  Committed<
    | Awaited<ReturnType<typeof mail.claimSharingMail>>
    | Awaited<ReturnType<typeof claimConnectionMail>>
  >
> {
  return {
    result: (await claimConnectionMail(db)) ?? (await mail.claimSharingMail(db)),
    hints: [],
  };
}
export const finishSharingMail = committedWrite(
  async (db: DatabaseExecutor, id: string, attempt: number, sent: boolean) => {
    const [connection] = await db
      .select({ id: connectionInvitations.id })
      .from(connectionInvitations)
      .where(eq(connectionInvitations.id, id));
    return connection
      ? finishConnectionMail(db, id, attempt, sent)
      : mail.finishSharingMail(db, id, attempt, sent);
  },
);
const clearMembershipSharingWrite = committedWrite(connections.clearMembershipSharingInTransaction);
export function clearMembershipSharing(
  db: DatabaseExecutor,
  userId: string,
  organizationId: string,
) {
  return clearMembershipSharingWrite(db, userId, organizationId);
}
