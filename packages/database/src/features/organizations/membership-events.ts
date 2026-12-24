import { committedWrite } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { applicationEvents, type ApplicationEventBus } from "../events";
import { clearMembershipSharingInTransaction } from "../messaging/sharing/connections";

type Membership = { db: DatabaseExecutor; userId: string; organizationId: string };
export type MembershipEvents = {
  "membership.created": Membership;
  "membership.deleted": Membership;
};

/** Better Auth has already changed membership. Commit cleanup and its access hints together. */
export const processMembershipChange = committedWrite(
  async (
    db: DatabaseExecutor,
    type: keyof MembershipEvents,
    userId: string,
    organizationId: string,
  ) => {
    await applicationEvents.emit(type, { db, userId, organizationId });
    return null;
  },
);

export function registerMembershipListeners(bus: ApplicationEventBus) {
  // Rejoining must not revive partner access from an earlier membership.
  bus.on("membership.created", clearSharing);
  bus.on("membership.deleted", clearSharing);
}

async function clearSharing({ db, userId, organizationId }: Membership) {
  await clearMembershipSharingInTransaction(db, userId, organizationId);
}
