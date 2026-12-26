import { readResult } from "@substrate/contracts/http-result";

import { queryOptions } from "@tanstack/react-query";

import { api, type Api, type ApiData } from "@/api/client";
import { queryKeys } from "@/queries/keys";

type SharingApi = Api["messaging"]["sharing"];
export type SharingInvitation = ApiData<SharingApi["invitation"]["$get"]>;
export type SharingAcceptance = ApiData<SharingApi["accept"]["$post"]>;
export type SharedConversation = ApiData<SharingApi["conversations"]["$get"]>[number];
export type SharingDetails = ApiData<SharingApi["details"]["$get"]>;

const sharing = api.messaging.sharing;

export const sharingInvitationOptions = (invitationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.sharingInvitations, invitationId],
    queryFn: ({ signal }) =>
      readResult(sharing.invitation.$get({ query: { invitationId } }, { init: { signal } })),
    retry: false,
  });
export const sharingOptions = (organizationId: string, conversationId: string) =>
  queryOptions({
    queryKey: queryKeys.conversationSharing(organizationId, conversationId),
    meta: { refreshError: "Couldn’t refresh sharing" },
    queryFn: ({ signal }) =>
      readResult(
        sharing.details.$get({ query: { organizationId, conversationId } }, { init: { signal } }),
      ),
  });
export const sharingConversationOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.conversationSharing(organizationId),
    queryFn: ({ signal }) =>
      readResult(sharing.conversations.$get({ query: { organizationId } }, { init: { signal } })),
  });
