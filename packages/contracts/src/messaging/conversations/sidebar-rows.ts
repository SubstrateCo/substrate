/**
 * A conversation the person hid stays out of their sidebar unless it has unread messages, which
 * can arrive while the hide commits, or it is the one open now, as when opened from search.
 */
export function shownInSidebar(
  conversation: { id: string; sidebarHidden: boolean; unreadCount?: number },
  selectedId?: string,
) {
  return (
    !conversation.sidebarHidden || !!conversation.unreadCount || conversation.id === selectedId
  );
}

/** Keep IDs only. Names and access always come from the current workspace query. */
export function visitConversation(visitedIds: readonly string[], conversationId: string) {
  return [conversationId, ...visitedIds.filter((id) => id !== conversationId)].slice(0, 50);
}

export function recentConversations<C extends { id: string; kind: string; joined: boolean }>(
  conversations: readonly C[],
  visitedIds: readonly string[],
) {
  const accessible = new Map(
    conversations.flatMap((conversation) =>
      conversation.joined && conversation.kind !== "discussion"
        ? [[conversation.id, conversation] as const]
        : [],
    ),
  );
  return visitedIds
    .flatMap((id) => {
      const conversation = accessible.get(id);
      return conversation ? [conversation] : [];
    })
    .slice(0, 5);
}

export const builtInSections = ["channel", "partner", "dm"] as const;
export type BuiltInSection = (typeof builtInSections)[number];
export const builtInSectionLabels: Record<BuiltInSection, string> = {
  channel: "Channels",
  partner: "Partner channels",
  dm: "Direct messages",
};

type Sectioned = { kind: string; partner: boolean; sidebarSectionId?: string | null };

function builtInFor(conversation: Sectioned): BuiltInSection {
  if (conversation.kind !== "channel") return "dm";
  return conversation.partner ? "partner" : "channel";
}

export type SidebarGroup<C> = {
  key: string;
  label: string;
  items: C[];
  /** Where a conversation dropped on the group moves: a section, or back to its built-in one. */
  target: { sectionId: string | null; label: string };
  section?: { id: string; name: string };
  builtIn?: BuiltInSection;
};

/** The person's sections first, then the built-in sections with every unfiled conversation. */
export function sidebarGroups<C extends Sectioned>(
  conversations: readonly C[],
  sections: readonly { id: string; name: string }[],
): SidebarGroup<C>[] {
  const known = new Set(sections.map((section) => section.id));
  const filed = (conversation: C) =>
    !!conversation.sidebarSectionId && known.has(conversation.sidebarSectionId);
  return [
    ...sections.map((section) => ({
      key: section.id,
      label: section.name,
      items: conversations.filter((conversation) => conversation.sidebarSectionId === section.id),
      target: { sectionId: section.id, label: section.name },
      section,
    })),
    ...builtInSections.map((builtIn) => ({
      key: builtIn,
      label: builtInSectionLabels[builtIn],
      items: conversations.filter(
        (conversation) => !filed(conversation) && builtInFor(conversation) === builtIn,
      ),
      target: { sectionId: null, label: builtInSectionLabels[builtIn] },
      builtIn,
    })),
  ];
}
