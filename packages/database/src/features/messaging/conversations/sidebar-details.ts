type Placement = {
  conversationId: string;
  sectionId: string | null;
  sortKey: string | null;
  hidden: boolean;
};

export function sidebarDetails(
  placements: readonly Placement[],
  connections: readonly { conversationId: string; organizationId: string }[],
) {
  const byConversation = new Map(placements.map((item) => [item.conversationId, item]));
  const partners = new Map<string, Set<string>>();
  for (const { conversationId, organizationId } of connections) {
    const ids = partners.get(conversationId);
    if (ids) ids.add(organizationId);
    else partners.set(conversationId, new Set([organizationId]));
  }
  const empty: ReadonlySet<string> = new Set();
  return (id: string) => ({
    placement: byConversation.get(id),
    connectedIds: partners.get(id) ?? empty,
  });
}
