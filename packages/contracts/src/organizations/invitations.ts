import type { OrganizationRole } from "../auth/permissions";

/** An invitation as a workspace's invitation list shows it. */
export type InvitationListItem = {
  id: string;
  email: string;
  role: OrganizationRole;
  status: string;
  expired: boolean;
  expiresAt: Date | string;
};

/** The invitation a person is asked to confirm declining. */
export type DeclineTarget = { id: string; organizationName?: string };

/** An invitation as the person invited sees it. */
export type ReceivedInvitation = {
  organizationName: string;
  role: string;
  email: string;
  inviterEmail?: string;
};

/**
 * Better Auth refuses an invitation only once `expiresAt` is earlier than now, so the expiry
 * instant itself is still acceptable. `useExpiryTime` changes `now` just after that instant.
 */
export function isInvitationExpired(expiresAt: string | Date, now: number) {
  return new Date(expiresAt).getTime() < now;
}

export type InvitationScreenState<T> =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "missing" }
  | { kind: "ready"; invitation: T };

export function invitationScreenState<T extends { expiresAt: string | Date; status: string }>({
  invitation,
  unavailable,
  failed,
  now,
}: {
  invitation: T | undefined;
  unavailable: boolean;
  failed: boolean;
  now: number;
}): InvitationScreenState<T> {
  if (unavailable) return { kind: "missing" };
  if (invitation) {
    if (invitation.status !== "pending" || isInvitationExpired(invitation.expiresAt, now))
      return { kind: "missing" };
    return { kind: "ready", invitation };
  }
  if (failed) return { kind: "error" };
  return { kind: "loading" };
}

/** The title and description of the screen where a person answers an invitation. */
export function invitationCopy(state: InvitationScreenState<ReceivedInvitation>) {
  if (state.kind === "ready")
    return {
      title: `Join ${state.invitation.organizationName}`,
      description: undefined,
    };
  if (state.kind === "missing")
    return {
      title: "This invitation isn't available",
      description:
        "It may have expired, been canceled, or been sent to another email. Sign in with the invited email, or ask the owner for a new invitation.",
    };
  return {
    title: "Join your team",
    description: undefined,
  };
}
