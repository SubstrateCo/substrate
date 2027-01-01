import { compareSidebarOrder, placeInSidebarOrder } from "@substrate/contracts/messaging/sidebar";

import { queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { currentViewerId, reconcileLocalChanges } from "../realtime/domain-policy";
import { realtimeHealth } from "../realtime/health";
import type { UnreadRows } from "./unread/read-state";
import {
  createSidebarSection,
  deleteSidebarSection,
  hideConversation,
  listSidebarSections,
  moveToSidebarSection,
  placeInSidebar,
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

export function addCreatedSection(sections: Sections | undefined, section: Sections[number]) {
  return sections && !sections.some(({ id }) => id === section.id)
    ? [...sections, section]
    : sections;
}

/** Shows a conversation in its new section at once; the refresh confirms it. */
function placeConversation(
  client: ReturnType<typeof useQueryClient>,
  organizationId: string,
  conversationId: string,
  sectionId: string | null,
) {
  client.setQueryData<Conversation[]>(queryKeys.conversationList(organizationId), (list) =>
    list?.map((conversation) => {
      if (conversation.id !== conversationId) return conversation;
      const sidebarSortKey =
        (conversation.sidebarSectionId ?? null) === sectionId ? conversation.sidebarSortKey : null;
      return { ...conversation, sidebarSectionId: sectionId, sidebarSortKey };
    }),
  );
}

/** Shows a conversation in its new place at once, with the keys the server writes. */
function orderConversation(
  client: ReturnType<typeof useQueryClient>,
  organizationId: string,
  { conversationId, sectionId, afterConversationId }: Placement,
) {
  client.setQueryData<Conversation[]>(queryKeys.conversationList(organizationId), (list) => {
    if (!list) return list;
    const section = list
      .filter(
        (conversation) =>
          conversation.joined &&
          !conversation.subject &&
          (conversation.sidebarSectionId ?? null) === sectionId,
      )
      .sort(compareSidebarOrder);
    const keys = placeInSidebarOrder(section, conversationId, afterConversationId);
    if (!keys) return list;
    return list.map((conversation) => {
      const sidebarSortKey = keys.get(conversation.id);
      if (conversation.id === conversationId)
        return { ...conversation, sidebarSectionId: sectionId, sidebarSortKey: sidebarSortKey! };
      return sidebarSortKey ? { ...conversation, sidebarSortKey } : conversation;
    });
  });
}

type Placement = {
  conversationId: string;
  sectionId: string | null;
  afterConversationId: string | null;
};

/**
 * Every sidebar write hints the person's own devices, this one included, which then read the list
 * and sections. While realtime is live, a write that succeeded leaves that read to its hint, and
 * shows itself meanwhile.
 */
export function settleSidebarWrite(client: QueryClient, organizationId: string) {
  return (error: Error | null) =>
    reconcileLocalChanges(client, organizationId, [{ domain: "messaging", scope: "sidebar" }], {
      live: error ? false : undefined,
    });
}

export function useSidebarSectionActions(organizationId: string, errors?: { move?: string }) {
  const client = useQueryClient();
  const settle = settleSidebarWrite(client, organizationId);
  const create = useMutation({
    mutationFn: (input: { name: string; conversationId?: string }) =>
      createSidebarSection({ data: { organizationId, ...input } }),
    onSuccess: (section, input) => {
      client.setQueryData<Sections>(queryKeys.sidebarSections(organizationId), (sections) =>
        addCreatedSection(sections, section),
      );
      if (input.conversationId)
        placeConversation(client, organizationId, input.conversationId, section.id);
    },
    onSettled: (_result, error) => settle(error),
  });
  const rename = useMutation({
    mutationFn: (input: { sectionId: string; name: string }) =>
      renameSidebarSection({ data: { organizationId, ...input } }),
    onSuccess: (renamed) =>
      client.setQueryData<Sections>(queryKeys.sidebarSections(organizationId), (sections) =>
        sections?.map((section) => (section.id === renamed.id ? renamed : section)),
      ),
    onSettled: (_result, error) => settle(error),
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
    onSettled: (_result, error) => settle(error),
  });
  const reorder = useMutation({
    meta: { errorMessage: "We couldn’t reorder your sections. Try again." },
    mutationFn: (sectionIds: string[]) =>
      reorderSidebarSections({ data: { organizationId, sectionIds } }),
    onMutate: (sectionIds) => {
      client.setQueryData<Sections>(queryKeys.sidebarSections(organizationId), (sections) =>
        sections
          ? sectionIds.flatMap((id) => sections.filter((section) => section.id === id))
          : sections,
      );
    },
    onSuccess: (sections) =>
      client.setQueryData<Sections>(queryKeys.sidebarSections(organizationId), sections),
    onSettled: (_result, error) => settle(error),
  });
  const move = useMutation({
    meta: errors?.move ? { errorMessage: errors.move } : undefined,
    mutationFn: (input: { conversationId: string; sectionId: string | null }) =>
      moveToSidebarSection({ data: { organizationId, ...input } }),
    onMutate: ({ conversationId, sectionId }) =>
      placeConversation(client, organizationId, conversationId, sectionId),
    onSettled: (_result, error) => settle(error),
  });
  const place = useMutation({
    meta: { errorMessage: "We couldn’t move this conversation. Try again." },
    mutationFn: (input: Placement) => placeInSidebar({ data: { organizationId, ...input } }),
    onMutate: (input) => orderConversation(client, organizationId, input),
    onSettled: (_result, error) => settle(error),
  });
  const hide = useMutation({
    mutationFn: (input: { conversationId: string; hidden: boolean }) =>
      hideConversation({ data: { organizationId, ...input } }),
    onMutate: ({ conversationId, hidden }) => {
      const userId = currentViewerId(client);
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
      return userId;
    },
    // Hiding reads the conversation, whose read and notification hints refresh the rest.
    onSettled: (_result, error, _input, userId) => {
      if (!error && realtimeHealth.isLive(organizationId)) return undefined;
      return reconcileLocalChanges(
        client,
        organizationId,
        [
          { domain: "messaging", scope: "sidebar" },
          { domain: "messaging", scope: "read" },
          { domain: "notifications", scope: "read" },
        ],
        {
          live: false,
          userId: realtimeHealth.isLive(organizationId) ? undefined : userId,
        },
      );
    },
  });
  return { create, rename, remove, reorder, move, place, hide };
}
