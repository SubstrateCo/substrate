import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateConversationLists } from "./mutations";
import { invalidateReadState } from "./unread/read-state";
import type { unreadCounts } from "@/api/messaging/read-state";
import {
  createSidebarSection,
  deleteSidebarSection,
  hideConversation,
  listSidebarSections,
  moveToSidebarSection,
  renameSidebarSection,
  reorderSidebarSections,
} from "@/api/messaging/sidebar";
import type { Conversation } from "@/lib/messaging/conversations";

export const sidebarSectionsOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.sidebarSections(organizationId),
    meta: { refreshError: "Couldn’t refresh your sections" },
    queryFn: ({ signal }) => listSidebarSections({ data: { organizationId }, signal }),
    retry: false,
  });

type Sections = Awaited<ReturnType<typeof listSidebarSections>>;
type UnreadRows = Awaited<ReturnType<typeof unreadCounts>>;

/** Shows a conversation in its new section at once; the refresh confirms it. */
function placeConversation(
  client: ReturnType<typeof useQueryClient>,
  organizationId: string,
  conversationId: string,
  sectionId: string | null,
) {
  client.setQueryData<Conversation[]>(queryKeys.conversationList(organizationId), (list) =>
    list?.map((conversation) =>
      conversation.id === conversationId
        ? { ...conversation, sidebarSectionId: sectionId }
        : conversation,
    ),
  );
}

export function useSidebarSectionActions(organizationId: string) {
  const client = useQueryClient();
  const settle = () => invalidateConversationLists(client, organizationId);
  const create = useMutation({
    mutationFn: (input: { name: string; conversationId?: string }) =>
      createSidebarSection({ data: { organizationId, ...input } }),
    onSuccess: (section, input) => {
      client.setQueryData<Sections>(queryKeys.sidebarSections(organizationId), (sections) =>
        sections ? [...sections, section] : sections,
      );
      if (input.conversationId)
        placeConversation(client, organizationId, input.conversationId, section.id);
    },
    onSettled: settle,
  });
  const rename = useMutation({
    mutationFn: (input: { sectionId: string; name: string }) =>
      renameSidebarSection({ data: { organizationId, ...input } }),
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: (sectionId: string) =>
      deleteSidebarSection({ data: { organizationId, sectionId } }),
    onSuccess: (_, sectionId) => {
      client.setQueryData<Sections>(queryKeys.sidebarSections(organizationId), (sections) =>
        sections?.filter((section) => section.id !== sectionId),
      );
      client.setQueryData<Conversation[]>(queryKeys.conversationList(organizationId), (list) =>
        list?.map((conversation) =>
          conversation.sidebarSectionId === sectionId
            ? { ...conversation, sidebarSectionId: null }
            : conversation,
        ),
      );
    },
    onSettled: settle,
  });
  const reorder = useMutation({
    mutationFn: (sectionIds: string[]) =>
      reorderSidebarSections({ data: { organizationId, sectionIds } }),
    onMutate: (sectionIds) => {
      client.setQueryData<Sections>(queryKeys.sidebarSections(organizationId), (sections) =>
        sections
          ? sectionIds.flatMap((id) => sections.filter((section) => section.id === id))
          : sections,
      );
    },
    onSettled: settle,
  });
  const move = useMutation({
    mutationFn: (input: { conversationId: string; sectionId: string | null }) =>
      moveToSidebarSection({ data: { organizationId, ...input } }),
    onMutate: ({ conversationId, sectionId }) =>
      placeConversation(client, organizationId, conversationId, sectionId),
    onSettled: settle,
  });
  const hide = useMutation({
    mutationFn: (input: { conversationId: string; hidden: boolean }) =>
      hideConversation({ data: { organizationId, ...input } }),
    onMutate: ({ conversationId, hidden }) => {
      client.setQueryData<Conversation[]>(queryKeys.conversationList(organizationId), (list) =>
        list?.map((conversation) =>
          conversation.id === conversationId
            ? { ...conversation, sidebarHidden: hidden }
            : conversation,
        ),
      );
      // Hiding reads the conversation, so its unread count would otherwise keep it listed.
      if (hidden)
        client.setQueryData<UnreadRows>(queryKeys.messageUnread(organizationId), (rows) =>
          rows?.filter((row) => row.conversationId !== conversationId),
        );
    },
    onSettled: () =>
      Promise.all([
        settle(),
        invalidateReadState(client, organizationId, { moved: true, cleared: true }),
      ]),
  });
  return { create, rename, remove, reorder, move, hide };
}
