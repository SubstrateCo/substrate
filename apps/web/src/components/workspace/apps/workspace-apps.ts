import type { AppId } from "@substrate/contracts/apps";
import type { ShortcutId } from "@substrate/contracts/desktop/shortcuts";

import type { LinkProps } from "@tanstack/react-router";

import {
  Inbox,
  Bot,
  CalendarDays,
  Contact,
  LayoutDashboard,
  ListTodo,
  MessageSquare,
  Table2,
  Folder,
  type LucideIcon,
} from "lucide-react";

export type WorkspaceApp = {
  label: string;
  icon: LucideIcon;
  to: NonNullable<LinkProps["to"]>;
  shortcut: ShortcutId;
};

// Declaration order is the workspace rail order.
export const appDetails = {
  messages: { label: "Messages", icon: MessageSquare },
  agents: { label: "Agents", icon: Bot },
  tasks: { label: "Tasks", icon: ListTodo },
  tables: { label: "Tables", icon: Table2 },
  files: { label: "Files", icon: Folder },
  interfaces: { label: "Interfaces", icon: LayoutDashboard },
  calendar: { label: "Calendar", icon: CalendarDays },
  contacts: { label: "Contacts", icon: Contact },
} satisfies Record<AppId, Pick<WorkspaceApp, "label" | "icon">>;

// SAFETY: The literal above contains exactly the contract's app IDs.
export const workspaceApps = (Object.keys(appDetails) as AppId[]).map(
  (id) => ({ id, ...appDetails[id], to: `/${id}`, shortcut: `app.${id}` }) as const,
) satisfies ReadonlyArray<WorkspaceApp & { id: AppId }>;

export const notificationsApp = {
  label: "Inbox",
  icon: Inbox,
  to: "/notifications",
  shortcut: "app.notifications",
} as const satisfies WorkspaceApp;

export type WorkspaceAppId = (typeof workspaceApps)[number]["id"];
