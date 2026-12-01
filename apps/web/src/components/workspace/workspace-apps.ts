import type { ShortcutId } from "@substrate/contracts/desktop/shortcuts";

import type { LinkProps } from "@tanstack/react-router";

import {
  Activity,
  Bell,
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

export const workspaceApps = [
  {
    id: "messages",
    label: "Messages",
    icon: MessageSquare,
    to: "/messages",
    shortcut: "app.messages",
  },
  {
    id: "agents",
    label: "Agents",
    icon: Bot,
    to: "/agents",
    shortcut: "app.agents",
  },
  {
    id: "tasks",
    label: "Tasks",
    icon: ListTodo,
    to: "/tasks",
    shortcut: "app.tasks",
  },
  { id: "tables", label: "Tables", icon: Table2, to: "/tables", shortcut: "app.tables" },
  { id: "files", label: "Files", icon: Folder, to: "/files", shortcut: "app.files" },
  {
    id: "interfaces",
    label: "Interfaces",
    icon: LayoutDashboard,
    to: "/interfaces",
    shortcut: "app.interfaces",
  },
  { id: "crm", label: "CRM", icon: Handshake, to: "/crm", shortcut: "app.crm" },

  {
    id: "interactions",
    label: "Interactions",
    icon: Activity,
    to: "/interactions",
    shortcut: "app.interactions",
  },
  {
    id: "calendar",
    label: "Calendar",
    icon: CalendarDays,
    to: "/calendar",
    shortcut: "app.calendar",
  },
] as const satisfies ReadonlyArray<WorkspaceApp & { id: string }>;

/** Contacts are a core app without a rail entry; links, search and Interactions open them. */
export const contactsApp = {
  label: "Contacts",
  icon: Contact,
  to: "/contacts",
} as const satisfies Omit<WorkspaceApp, "shortcut">;

export const notificationsApp = {
  label: "Notifications",
  icon: Bell,
  to: "/notifications",
  shortcut: "app.notifications",
} as const satisfies WorkspaceApp;

export type WorkspaceAppId = (typeof workspaceApps)[number]["id"];
