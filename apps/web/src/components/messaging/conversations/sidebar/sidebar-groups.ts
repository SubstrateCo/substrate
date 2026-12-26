import type { ConversationKind } from "@substrate/contracts/messaging/input";
import { compareSidebarOrder, type SidebarSection } from "@substrate/contracts/messaging/sidebar";

import type { TypedActor } from "@/lib/actors/identity";
import type { Conversation } from "@/lib/messaging/conversations";

export function conversationPresenceActor(
  kind: ConversationKind | undefined,
  members: readonly (TypedActor & { actorId: string; userId: string | null })[],
  viewerId?: string,
) {
  if (kind !== "dm" || !members.length) return undefined;
  const partner = members.find((member) => !viewerId || member.userId !== viewerId) ?? members[0];
  return partner?.type === "human" ? partner.actorId : undefined;
}

const sectionLabels = { channel: "Channels", partner: "Partner channels", dm: "Direct messages" };
const builtInSections = ["channel", "partner", "dm"] as const;
type BuiltInSection = (typeof builtInSections)[number];

export const sidebarId = "conversation-sidebar";

export function focusConversationSidebar() {
  document
    .querySelector<HTMLElement>(`#${sidebarId} [aria-current="page"], #${sidebarId} button`)
    ?.focus();
}

export type SidebarGroup = {
  key: string;
  label: string;
  items: Conversation[];
  section?: SidebarSection;
  builtIn?: BuiltInSection;
};

function builtInFor(conversation: Conversation): BuiltInSection {
  if (conversation.kind !== "channel") return "dm";
  return conversation.partner ? "partner" : "channel";
}

export function sidebarGroups(
  conversations: Conversation[],
  sections: SidebarSection[],
): SidebarGroup[] {
  const groups: SidebarGroup[] = [
    ...sections.map((section) => ({
      key: section.id,
      label: section.name,
      items: [],
      section,
    })),
    ...builtInSections.map((builtIn) => ({
      key: builtIn,
      label: sectionLabels[builtIn],
      items: [],
      builtIn,
    })),
  ];
  const byKey = new Map(groups.map((group) => [group.key, group.items]));
  for (const conversation of conversations) {
    const id = conversation.sidebarSectionId;
    const filed = id ? byKey.get(id) : undefined;
    (filed ?? byKey.get(builtInFor(conversation))!).push(conversation);
  }
  for (const group of groups) group.items.sort(compareSidebarOrder);
  return groups;
}
