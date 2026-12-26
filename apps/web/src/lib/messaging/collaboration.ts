import type { Api, ApiData } from "@/api/client";

type Connections = ApiData<Api["connections"]["$get"]>;
type SharedConversation = ApiData<Api["messaging"]["sharing"]["conversations"]["$get"]>[number];

export const collaborationTabs = ["connections", "conversations", "invitations"] as const;
export type CollaborationTab = (typeof collaborationTabs)[number];

export const isCollaborationTab = (value: string): value is CollaborationTab =>
  collaborationTabs.some((tab) => tab === value);

export function sharedConversationName(conversation: SharedConversation) {
  if (conversation.displayName) return conversation.displayName;
  if (conversation.accessible) return "Channel";
}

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

/** Connection invitations waiting on either side. */
export function collaborationInvitations(
  connectionInvitations: Connections["invitations"],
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

function connectionInvitationStatus(invitation: Connections["invitations"][number]) {
  if (invitation.incoming) return "Needs review";
  if (invitation.deliveryAttempts >= 5 && !invitation.deliveredAt) return "Email not delivered";
  return "Waiting for approval";
}
