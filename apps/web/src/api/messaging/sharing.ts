import { api, get, mutation } from "@/api/client";

const sharing = api.messaging.sharing;
export const getSharingInvitation = get(sharing.invitation.$get);
export type SharingInvitation = Awaited<ReturnType<typeof getSharingInvitation>>;
export const acceptSharingInvitation = mutation(sharing.accept.$post);
export type SharingAcceptance = Awaited<ReturnType<typeof acceptSharingInvitation>>;
export const declineSharingInvitation = mutation(sharing.decline.$post);
export const shareOrganization = mutation(sharing.organization.$post);
export const disconnectSharing = mutation(sharing.disconnect.$post);
export const removeSharing = mutation(sharing.remove.$post);
export const listSharing = get(sharing.details.$get);
export const listSharingConversations = get(sharing.conversations.$get);
export type SharedConversation = Awaited<ReturnType<typeof listSharingConversations>>[number];
export type SharingDetails = Awaited<ReturnType<typeof listSharing>>;
