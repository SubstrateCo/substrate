import type { Connections } from "@/api/connections";
import type { listSharingInbox, SharedConversation } from "@/api/messaging/sharing";

export const collaborationTabs = ["connections", "conversations", "invitations"] as const;
export type CollaborationTab = (typeof collaborationTabs)[number];

export const isCollaborationTab = (value: string): value is CollaborationTab =>
  collaborationTabs.some((tab) => tab === value);

export function sharedConversationName(conversation: SharedConversation) {
  if (conversation.displayName) return conversation.displayName;
  if (conversation.accessible)
    return conversation.kind === "dm" ? "Direct message" : "Group conversation";
}

type SharingRequest = Awaited<ReturnType<typeof listSharingInbox>>[number];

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

/** One list of everything waiting on either side: connections first, then sharing requests. */
export function collaborationInvitations(
  connectionInvitations: Connections["invitations"],
  requests: SharingRequest[],
): CollaborationInvitation[] {
  return [
    ...connectionInvitations.map((invitation) => ({
      id: invitation.id,
      name: invitation.incoming ? invitation.organizationName : invitation.email,
      detail: null,
      type: invitation.incoming ? "Connection request" : "Connection invitation",
      status: connectionInvitationStatus(invitation),
      expiresAt: invitation.expiresAt,
      incoming: invitation.incoming,
    })),
    ...requests.map((request) => ({
      id: request.id,
      name: request.name ?? "Conversation",
      detail: request.email,
      type: request.purpose === "organization" ? "Channel request" : "Conversation invitation",
      status: "Needs review",
      expiresAt: request.expiresAt,
      incoming: true,
    })),
  ];
}

function connectionInvitationStatus(invitation: Connections["invitations"][number]) {
  if (invitation.incoming) return "Needs review";
  if (invitation.deliveryAttempts >= 5 && !invitation.deliveredAt) return "Email not delivered";
  return "Waiting for approval";
}
