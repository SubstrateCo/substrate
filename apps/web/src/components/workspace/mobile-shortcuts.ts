import type { ParsedLocation } from "@tanstack/react-router";

import { defineScopedPreference } from "@/lib/device-preferences/preference";
import { z } from "zod";

const searchValueSchema = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);
const shortcutSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("search") }),
  z.object({
    kind: z.literal("page"),
    pathname: z.string().startsWith("/"),
    threadId: z.string().optional(),
    search: z.record(z.string(), searchValueSchema.optional()),
  }),
]);

export type MobileShortcut = z.infer<typeof shortcutSchema>;

const defaultSearch = [
  ["/tasks", "tab", "tasks"],
  ["/agents", "view", "messages"],
  ["/files", "view", "all"],
  ["/contacts", "section", "people"],
  ["/interactions", "section", "dashboard"],
  ["/interactions", "days", "30"],
  ["/interactions", "loggedBy", "me"],
  ["/calendar", "section", "calendar"],
  ["/crm", "section", "deals"],
] as const;

function destinationSearch(
  pathname: string,
  search: Extract<MobileShortcut, { kind: "page" }>["search"],
) {
  return Object.fromEntries(
    Object.entries(search).filter(
      ([key, value]) =>
        value !== undefined &&
        !defaultSearch.some(
          ([path, name, defaultValue]) =>
            path === pathname && name === key && defaultValue === value,
        ) &&
        !(pathname === "/tasks" && search.taskId && key === "tab"),
    ),
  );
}

// Store navigation only. Names, avatars and message excerpts come from current accessible data.
export const mobileShortcutsPreference = defineScopedPreference(
  ({ userId, organizationId }: { userId: string; organizationId: string }) =>
    `substrate:${userId}:${organizationId}:mobile-shortcuts`,
  { schema: z.array(shortcutSchema).max(4), fallback: [] },
);

export function shortcutKey(shortcut: MobileShortcut): string {
  if (shortcut.kind === "search") return "search";
  if (shortcut.pathname === "/messages" && shortcut.search.conversationId)
    return `messages:${String(shortcut.search.conversationId)}:${String(shortcut.threadId ?? shortcut.search.messageId ?? "")}`;
  return `${shortcut.pathname}:${JSON.stringify(
    Object.entries(destinationSearch(shortcut.pathname, shortcut.search)).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  )}`;
}

export function visitShortcut(history: MobileShortcut[], shortcut: MobileShortcut) {
  const key = shortcutKey(shortcut);
  return [shortcut, ...history.filter((entry) => shortcutKey(entry) !== key)].slice(0, 4);
}

export function pageShortcut(
  pathname: string,
  search: ParsedLocation["search"],
  organizationId: string,
): MobileShortcut {
  const page = pathname.replace(/\/$/, "");
  return {
    kind: "page",
    pathname: page,
    search: {
      ...destinationSearch(
        page,
        Object.fromEntries(
          Object.entries(search).flatMap(([key, value]) => {
            const parsed = searchValueSchema.safeParse(value);
            return parsed.success ? [[key, parsed.data]] : [];
          }),
        ),
      ),
      workspaceId: organizationId,
    },
  };
}
