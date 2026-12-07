export const collaborationTabs = ["connections", "conversations", "invitations"] as const;
export type CollaborationTab = (typeof collaborationTabs)[number];

export const isCollaborationTab = (value: string): value is CollaborationTab =>
  collaborationTabs.some((tab) => tab === value);

/** A shared channel's name, or undefined when the viewer cannot open it. */
export function sharedConversationName(conversation: {
  displayName: string | null;
  accessible: boolean;
}) {
  if (conversation.displayName) return conversation.displayName;
  if (conversation.accessible) return "Channel";
}

/** A shared channel's partners: the first by name, then how many more. */
export function sharedPartnerLabel({
  partnerOrganizationName,
  partnerOrganizationCount,
}: {
  partnerOrganizationName: string | null;
  partnerOrganizationCount: number;
}) {
  if (!partnerOrganizationName) return null;
  return partnerOrganizationCount > 1
    ? `${partnerOrganizationName} and ${partnerOrganizationCount - 1} more`
    : partnerOrganizationName;
}

export function memberCountLabel(count: number | null) {
  if (count === null) return "";
  return `${count} ${count === 1 ? "member" : "members"}`;
}

/** A connection action that asks first: disconnecting a partner or revoking an invitation. */
export type ConnectionConfirmation = { kind: "disconnect" | "revoke"; id: string; name: string };

export type CollaborationInvitation = {
  id: string;
  name: string;
  detail: string | null;
  type: string;
  status: string;
  expiresAt: Date | string;
  /** Incoming invitations open the review screen. Sent ones can be revoked. */
  incoming: boolean;
};

type ConnectionInvitation = {
  id: string;
  incoming: boolean;
  organizationName: string;
  email: string;
  expiresAt: Date | string;
  deliveryAttempts: number;
  deliveredAt: Date | string | null;
};

/** Connection invitations waiting on either side. */
export function collaborationInvitations(
  connectionInvitations: readonly ConnectionInvitation[],
): CollaborationInvitation[] {
  return connectionInvitations.map((invitation) => ({
    id: invitation.id,
    name: invitation.incoming ? invitation.organizationName : invitation.email,
    detail: null,
    type: invitation.incoming ? "Connection request" : "Connection invitation",
    status: connectionInvitationStatus(invitation),
    expiresAt: invitation.expiresAt,
    incoming: invitation.incoming,
  }));
}

function connectionInvitationStatus(invitation: ConnectionInvitation) {
  if (invitation.incoming) return "Needs review";
  if (invitation.deliveryAttempts >= 5 && !invitation.deliveredAt) return "Email not delivered";
  return "Waiting for approval";
}
