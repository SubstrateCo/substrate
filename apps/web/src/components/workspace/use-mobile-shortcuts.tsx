import { useQueries, useQuery } from "@tanstack/react-query";
import { getRouteApi, useLocation, type LinkProps } from "@tanstack/react-router";

import { useEffect, useRef, type ReactNode } from "react";

import {
  mobileShortcutsPreference,
  pageShortcut,
  shortcutKey,
  visitShortcut,
  type MobileShortcut,
} from "./mobile-shortcuts";
import { useMobileTaskShortcuts } from "./use-mobile-task-shortcuts";
import { contactsApp, workspaceApps } from "./workspace-apps";
import { ConversationAvatar } from "@/components/messaging/conversations/conversation-avatar";
import { usePreference } from "@/lib/device-preferences";
import { conversationName } from "@/lib/messaging/conversations";
import { messageTargetOptions } from "@/queries/context/links";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { FolderKanban, Hash, ListTodo, MessagesSquare, Search } from "lucide-react";

const frameRoute = getRouteApi("/_authenticated/_frame");
type App = (typeof workspaceApps)[number];

export type ResolvedMobileShortcut = {
  key: string;
  label: string;
  icon: ReactNode;
  target: MobileShortcut;
  appId?: App["id"];
  to?: NonNullable<LinkProps["to"]>;
  search?: LinkProps["search"];
};

export function useMobileShortcuts(apps: readonly App[], searchable: boolean) {
  const { session } = frameRoute.useRouteContext();
  const userId = session.user.id;
  const organizationId = session.session.activeOrganizationId ?? "";
  const preference = mobileShortcutsPreference({ userId, organizationId });
  const history = usePreference(preference);
  const location = useLocation();
  const current = pageShortcut(location.pathname, location.search, organizationId);
  const candidates = [...history, current];
  const resolveTask = useMobileTaskShortcuts(
    organizationId,
    apps.some(({ id }) => id === "tasks"),
    candidates,
  );
  const messagesEnabled = apps.some(({ id }) => id === "messages");
  const conversations = useQuery({
    ...conversationsQueryOptions(organizationId),
    enabled: !!organizationId && messagesEnabled,
  });
  const threadCandidates = candidates
    .filter(
      (entry) =>
        entry.kind === "page" &&
        entry.pathname === "/messages" &&
        entry.search.conversationId &&
        entry.search.messageId,
    )
    .filter(
      (entry, index, entries) =>
        entries.findIndex((item) => shortcutKey(item) === shortcutKey(entry)) === index,
    );
  const targets = useQueries({
    queries: threadCandidates.map((entry) =>
      messageTargetOptions(
        organizationId,
        entry.kind === "page" ? String(entry.search.conversationId) : undefined,
        entry.kind === "page" ? String(entry.search.messageId) : undefined,
      ),
    ),
  });
  const resolve = (entry: MobileShortcut): ResolvedMobileShortcut | undefined => {
    if (entry.kind === "search")
      return searchable
        ? { key: "search", label: "Search", icon: <Search className="size-5" />, target: entry }
        : undefined;
    if (!organizationId || entry.search.workspaceId !== organizationId) return;
    const app = [...apps, { ...contactsApp, id: undefined }].find(
      (item) => entry.pathname === item.to,
    );
    if (!app) return;
    const Icon = app.icon;
    const base = {
      key: shortcutKey(entry),
      label: app.id === "messages" ? "Chat" : app.label,
      icon: <Icon className="size-5" />,
      target: entry,
      appId: app.id,
      to: app.to,
      search: entry.search,
    };
    if (app.id === "tasks" && (entry.search.projectId || entry.search.taskId)) {
      const task = resolveTask(entry);
      if (!task) return;
      return {
        ...base,
        label: task.label,
        icon:
          task.kind === "project" ? (
            <FolderKanban className="size-5" />
          ) : (
            <ListTodo className="size-5" />
          ),
      };
    }
    if (app.id !== "messages" || !entry.search.conversationId) return base;
    // Never use cached names after an access failure, even while Query retains old data.
    const conversation = !conversations.error
      ? conversations.data?.find((item) => item.id === entry.search.conversationId && item.joined)
      : undefined;
    if (!conversation) return;
    if (entry.search.messageId) {
      const index = threadCandidates.findIndex((item) => shortcutKey(item) === shortcutKey(entry));
      const target = targets[index];
      if (!target.data || target.error) return;
      const root = target.data.root;
      const targetEntry = { ...entry, threadId: root.id };
      return {
        ...base,
        appId: undefined,
        key: shortcutKey(targetEntry),
        target: targetEntry,
        label: root.body.replace(/\s+/g, " ").trim().slice(0, 80) || "Thread",
        icon: <MessagesSquare className="size-5" />,
      };
    }
    return {
      ...base,
      appId: undefined,
      label: conversationName(conversation),
      icon:
        conversation.kind === "channel" ? (
          <Hash className="size-5" />
        ) : (
          <ConversationAvatar
            kind={conversation.kind}
            members={conversation.members}
            viewerId={userId}
          />
        ),
    };
  };
  const selected = resolve(current);
  const selectedKey = selected?.key;
  const selectedTarget = selected?.target;
  const lastVisit = useRef("");
  const visitKey = `${userId}:${organizationId}:${location.href}:${selectedKey ?? ""}`;
  const { read, write } = preference;
  useEffect(() => {
    if (!selectedTarget || !organizationId || lastVisit.current === visitKey) return;
    lastVisit.current = visitKey;
    write(visitShortcut(read(), selectedTarget));
  }, [lastVisit, organizationId, read, write, selectedTarget, visitKey]);
  const seeds: MobileShortcut[] = [
    ...["/messages", "/agents", "/tasks"].map((pathname) =>
      pageShortcut(pathname, {}, organizationId),
    ),
    { kind: "search" },
  ];
  const resolved = [...history, ...seeds].flatMap((entry) => {
    const destination = resolve(entry);
    return destination ? [destination] : [];
  });
  const shortcuts = resolved
    .filter((entry, index) => resolved.findIndex((item) => item.key === entry.key) === index)
    .slice(0, 4);
  return {
    shortcuts,
    selectedKey,
    organizationId,
    visit: (entry: MobileShortcut) => write(visitShortcut(read(), entry)),
    visitSearch: () => preference.write(visitShortcut(preference.read(), { kind: "search" })),
  };
}
