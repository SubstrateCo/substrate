import type { AttentionSummary } from "@substrate/contracts/attention";

export type AppBadge = { unread: boolean; label: string; tone: "primary" | "warning" };

export type WorkspaceBadges = {
  messages: AppBadge;
  agents: AppBadge;
  inbox: AppBadge;
  /** The account's attention count across workspaces, for the operating system's icon badge. */
  total: number;
};

/**
 * The tab bar's dots, as the web rail shows them. A read that failed shows no dot. The Inbox dot is
 * the workspace's Focus count; when an agent needs the person, it takes the warning tone.
 */
export function workspaceBadges({
  organizationId,
  unreadMessages,
  agentsNeedYou,
  attention,
}: {
  organizationId: string;
  unreadMessages: boolean | undefined;
  agentsNeedYou: boolean | undefined;
  attention: AttentionSummary | undefined;
}): WorkspaceBadges {
  const needsYou = !!agentsNeedYou;
  const focus =
    attention?.organizations.find((row) => row.organizationId === organizationId)?.count ?? 0;
  return {
    messages: { unread: !!unreadMessages, label: "unread messages", tone: "primary" },
    agents: { unread: needsYou, label: "needs you", tone: "warning" },
    inbox: {
      unread: focus > 0,
      label: needsYou ? "needs your action" : "needs your attention",
      tone: needsYou ? "warning" : "primary",
    },
    total: attention?.count ?? 0,
  };
}

/** The accessible name of a tab with its dot. */
export function badgeLabel(label: string, badge: AppBadge | undefined) {
  return badge?.unread ? `${label}, ${badge.label}` : label;
}
