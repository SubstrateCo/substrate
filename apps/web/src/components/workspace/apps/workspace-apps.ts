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
  railApp("calendar", "Calendar", CalendarDays),
  railApp("contacts", "Contacts", Contact),
] as const satisfies ReadonlyArray<WorkspaceApp & { id: string }>;

export const notificationsApp = {
  label: "Inbox",
  icon: Inbox,
  to: "/notifications",
  shortcut: "app.notifications",
} as const satisfies WorkspaceApp;

export type WorkspaceAppId = (typeof workspaceApps)[number]["id"];
