import { organizationId } from "../../workspace";
import { conversationTargetInput } from "../input";
import { z } from "zod";

/** A shared channel's state from the viewer organization's side. */
export type SharedConversationStatus = "connected";

/** Older actions remain in the history of channels shared through invitations. */
export type SharingEventAction =
  | "shared"
  | "invited"
  | "approval-requested"
  | "accepted"
  | "revoked"
  | "declined"
  | "disconnected"
  | "removed";

/** What a sharing event did, after the name of the person who did it. */
export const sharingEventLabels: Record<SharingEventAction, string> = {
  shared: "shared the channel with an organization",
  invited: "sent an invitation",
  "approval-requested": "requested organization approval",
  accepted: "accepted an invitation",
  revoked: "revoked an invitation",
  declined: "declined an invitation",
  disconnected: "stopped sharing with an organization",
  removed: "removed a participant",
};

export type SharingConfirmation = {
  kind: "disconnect" | "remove";
  id: string;
  name: string;
};

export type SharingAction =
  | { kind: "share"; partnerOrganizationId: string }
  | Pick<SharingConfirmation, "kind" | "id">;

export const sharingInvitationInput = z.object({ invitationId: z.uuid() });
export const sharingAcceptInput = sharingInvitationInput.extend({ organizationId });
export const sharingRemoveInput = conversationTargetInput.extend({ actorId: z.uuid() });
export const sharingOrganizationInput = conversationTargetInput.extend({
  partnerOrganizationId: organizationId,
});
