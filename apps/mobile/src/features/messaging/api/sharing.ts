import { readResult } from "@substrate/contracts/http-result";

import type { ConversationTarget } from "./conversations";
import { api } from "@/api/client";

const sharing = api.messaging.sharing;
const init = (signal?: AbortSignal) => ({ init: { signal } });

export const getSharingDetails = (query: ConversationTarget, signal?: AbortSignal) =>
  readResult(sharing.details.$get({ query }, init(signal)));
export const listConnections = (query: { organizationId: string }, signal?: AbortSignal) =>
  readResult(api.connections.$get({ query }, init(signal)));
export const listSharingInbox = async (query: { organizationId: string }, signal?: AbortSignal) =>
  (await listConnections(query, signal)).invitations.filter((invitation) => invitation.incoming);
export const getSharingInvitation = (query: { invitationId: string }, signal?: AbortSignal) =>
  readResult(sharing.invitation.$get({ query }, init(signal)));
export const shareOrganization = (json: ConversationTarget & { partnerOrganizationId: string }) =>
  readResult(sharing.organization.$post({ json }));
export const disconnectSharing = (json: ConversationTarget & { partnerOrganizationId: string }) =>
  readResult(sharing.disconnect.$post({ json }));
export const removeSharing = (json: ConversationTarget & { actorId: string }) =>
  readResult(sharing.remove.$post({ json }));
export const acceptSharingInvitation = (json: { invitationId: string; organizationId: string }) =>
  readResult(sharing.accept.$post({ json }));
export const declineSharingInvitation = (json: { invitationId: string }) =>
  readResult(sharing.decline.$post({ json }));
export const listSharedConversations = (query: { organizationId: string }, signal?: AbortSignal) =>
  readResult(sharing.conversations.$get({ query }, init(signal)));
export const inviteConnection = (json: { organizationId: string; email: string }) =>
  readResult(api.connections.invite.$post({ json }));
export const revokeConnection = (json: { organizationId: string; invitationId: string }) =>
  readResult(api.connections.revoke.$post({ json }));
export const disconnectConnection = (json: { organizationId: string; connectionId: string }) =>
  readResult(api.connections.disconnect.$post({ json }));
