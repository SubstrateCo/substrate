import type { AppId } from "@substrate/contracts/apps";
import type { ShortcutId } from "@substrate/contracts/desktop/shortcuts";

import type { LinkProps } from "@tanstack/react-router";

import {
  Activity,
  Inbox,
  Bot,
  CalendarDays,
  Contact,
  Handshake,
  LayoutDashboard,
  ListTodo,
  MessageSquare,
  Table2,
  Folder,
  type LucideIcon,
} from "lucide-react";

type WorkspaceApp = {
  label: string;
  icon: LucideIcon;
  to: NonNullable<LinkProps["to"]>;
  shortcut: ShortcutId;
};

function railApp<Id extends AppId, Label extends string>(id: Id, label: Label, icon: LucideIcon) {
  return { id, label, icon, to: `/${id}`, shortcut: `app.${id}` } as const;
}

export const workspaceApps = [
  railApp("messages", "Messages", MessageSquare),
  railApp("agents", "Agents", Bot),
  railApp("tasks", "Tasks", ListTodo),
  railApp("tables", "Tables", Table2),
  railApp("files", "Files", Folder),
  railApp("interfaces", "Interfaces", LayoutDashboard),
  railApp("crm", "CRM", Handshake),
  railApp("interactions", "Interactions", Activity),
  railApp("calendar", "Calendar", CalendarDays),
] as const satisfies ReadonlyArray<WorkspaceApp & { id: string }>;

/** Contacts are a core app without a rail entry; links, search and Interactions open them. */
export const contactsApp = {
  label: "Contacts",
  icon: Contact,
  to: "/contacts",
} as const satisfies Omit<WorkspaceApp, "shortcut">;

export const notificationsApp = {
  label: "Inbox",
  icon: Inbox,
  to: "/notifications",
  shortcut: "app.notifications",
} as const satisfies WorkspaceApp;

export type WorkspaceAppId = (typeof workspaceApps)[number]["id"];
