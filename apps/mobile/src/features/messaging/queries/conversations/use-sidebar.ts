import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createSidebarSection,
  deleteSidebarSection,
  hideConversation,
  listSidebarSections,
  moveToSidebarSection,
  renameSidebarSection,
  reorderSidebarSections,
} from "../../api/sidebar";
import { messagingKeys } from "../../keys";
import { useMessagingScope } from "../../scope";
import type { Conversation } from "../../types";

export function useSidebarSections(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  return useQuery({
    queryKey: messagingKeys.sidebarSections(scope),
    queryFn: ({ signal }) => listSidebarSections({ organizationId: scope.organizationId }, signal),
    retry: false,
  });
}

type UnreadRows = { conversationId: string }[];

/**
 * The person's own sections and where their conversations sit. Each change shows at once from
 * the cache; the realtime `sidebar` hint, or the refresh after the write, confirms it.
 */
export function useSidebarSectionActions(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  const sectionsKey = messagingKeys.sidebarSections(scope);
  const listKey = messagingKeys.conversations(scope);
  const settle = () =>
    client.invalidateQueries({ queryKey: [...messagingKeys.all(scope), "conversations"] });
  const place = (conversationId: string, patch: Partial<Conversation>) =>
    client.setQueryData<Conversation[]>(listKey, (list) =>
      list?.map((conversation) =>
        conversation.id === conversationId ? { ...conversation, ...patch } : conversation,
      ),
    );
  return {
    create: useMutation({
      mutationFn: (input: { name: string; conversationId?: string }) =>
        createSidebarSection({ organizationId, ...input }),
      onSuccess: (section, input) => {
        client.setQueryData<SidebarSection[]>(sectionsKey, (sections) =>
          sections ? [...sections, section] : sections,
        );
        if (input.conversationId) place(input.conversationId, { sidebarSectionId: section.id });
      },
      onSettled: settle,
    }),
    rename: useMutation({
      mutationFn: (input: { sectionId: string; name: string }) =>
        renameSidebarSection({ organizationId, ...input }),
      onSuccess: (renamed) =>
        client.setQueryData<SidebarSection[]>(sectionsKey, (sections) =>
          sections?.map((section) => (section.id === renamed.id ? renamed : section)),
        ),
      onSettled: settle,
    }),
    remove: useMutation({
      mutationFn: (sectionId: string) => deleteSidebarSection({ organizationId, sectionId }),
      onSuccess: (_, sectionId) => {
        client.setQueryData<SidebarSection[]>(sectionsKey, (sections) =>
          sections?.filter((section) => section.id !== sectionId),
        );
        client.setQueryData<Conversation[]>(listKey, (list) =>
          list?.map((conversation) =>
            conversation.sidebarSectionId === sectionId
              ? { ...conversation, sidebarSectionId: null }
              : conversation,
          ),
        );
      },
      onSettled: settle,
    }),
    reorder: useMutation({
      mutationFn: (sectionIds: string[]) => reorderSidebarSections({ organizationId, sectionIds }),
      onMutate: (sectionIds) =>
        client.setQueryData<SidebarSection[]>(sectionsKey, (sections) =>
          sections
            ? sectionIds.flatMap((id) => sections.filter((section) => section.id === id))
            : sections,
        ),
      onSuccess: (sections) => client.setQueryData(sectionsKey, sections),
      onSettled: settle,
    }),
    move: useMutation({
      mutationFn: (input: { conversationId: string; sectionId: string | null }) =>
        moveToSidebarSection({ organizationId, ...input }),
      onMutate: ({ conversationId, sectionId }) =>
        place(conversationId, { sidebarSectionId: sectionId }),
      onSettled: settle,
    }),
    hide: useMutation({
      mutationFn: (input: { conversationId: string; hidden: boolean }) =>
        hideConversation({ organizationId, ...input }),
      onMutate: ({ conversationId, hidden }) => {
        place(conversationId, { sidebarHidden: hidden });
        // Hiding reads the conversation, so its unread count would otherwise keep it listed.
        if (hidden)
          client.setQueryData<UnreadRows>(messagingKeys.unread(scope), (rows) =>
            rows?.filter((row) => row.conversationId !== conversationId),
          );
      },
      onSettled: () =>
        Promise.all([
          settle(),
          client.invalidateQueries({ queryKey: messagingKeys.unread(scope) }),
        ]),
    }),
  };
}
