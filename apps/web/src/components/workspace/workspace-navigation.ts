import type { ReactNode } from "react";

import type { workspaceApps, WorkspaceAppId } from "./apps/workspace-apps";

export type AppBadge = { unread: boolean; unreadLabel?: string; dotTone?: "primary" | "warning" };

export type WorkspaceNavigationProps = {
  apps: readonly (typeof workspaceApps)[number][];
  badges: Partial<Record<WorkspaceAppId, AppBadge>>;
  inboxBadge: AppBadge;
  otherWorkspaceCount: number;
  switcher: ReactNode;
  userMenu: ReactNode;
  searchable: boolean;
};
