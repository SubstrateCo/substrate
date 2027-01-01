import { agentAlert, attentionSummary, type AgentAlert } from "@substrate/contracts/attention";
import { contextEntityTypes } from "@substrate/contracts/context/input";
import { notificationCursor } from "@substrate/contracts/context/notification-groups";
import { storedConversationKind } from "@substrate/contracts/messaging/input";
import { notificationKinds } from "@substrate/contracts/notifications/alerts";
import { accountNotificationPreferences } from "@substrate/contracts/notifications/preferences";
import { utcTimestamp } from "@substrate/contracts/timestamps";

import type { MessageNotice } from "./message-notifications.ts";
import type { AlertPreferences } from "./native-alerts.ts";
import { z } from "zod";

const feed = z.object({
  success: z.literal(true),
  data: z.object({
    nextCursor: notificationCursor.nullable(),
    items: z.array(
      z.object({
        id: z.uuid(),
        createdAt: utcTimestamp,
        readAt: utcTimestamp.nullable(),
        kind: z.enum(notificationKinds),
        alert: z.boolean().default(true),
        conversationId: z.uuid().nullable(),
        messageId: z.uuid().nullable(),
        entityId: z.uuid().nullable().default(null),
        entityType: z.enum(contextEntityTypes).nullable(),
        location: z.uuid().nullable(),
        title: z.string().max(500).default("New message"),
        actorName: z.string().max(500).nullable().default(null),
        excerpt: z.string().max(2000).nullable().default(null),
        source: z
          .object({
            name: z.string().max(500),
            kind: storedConversationKind.or(z.literal("record")).optional(),
          })
          .nullable()
          .default(null),
      }),
    ),
  }),
});

type FeedOptions = {
  backend: string;
  fetchAPI: (url: string, init: RequestInit) => Promise<Response>;
};

const summary = z.object({ success: z.literal(true), data: attentionSummary });

export async function readNotificationWorkspaces(options: FeedOptions): Promise<string[]> {
  const url = new URL("/api/v1/attention", options.backend);
  const response = await options.fetchAPI(url.href, { method: "GET", redirect: "error" });
  if (!response.ok) throw new Error("Notification workspaces unavailable.");
  return summary.parse(await response.json()).data.organizations.map((item) => item.organizationId);
}

/** The server's largest page of notification groups. */
const pageSize = 20;
/** Native alerts consider at most this many unread notification groups, newest first. */
const unreadLimit = 100;

/**
 * The newest unread notification groups, at most `unreadLimit`. Native alerts show only unread
 * ones and retract an alert once it is read, so read groups are never needed.
 */
export async function readNotificationFeed(
  options: FeedOptions,
  organizationId: string,
  signal?: AbortSignal,
): Promise<MessageNotice[]> {
  const rows: MessageNotice[] = [];
  let after: string | null = null;
  do {
    const url = new URL("/api/v1/context/notifications/alerts", options.backend);
    url.searchParams.set("organizationId", organizationId);
    url.searchParams.set("filter", "unread");
    url.searchParams.set("limit", String(pageSize));
    if (after) url.searchParams.set("after", after);
    signal?.throwIfAborted();
    const response = await options.fetchAPI(url.href, { method: "GET", redirect: "error", signal });
    if (!response.ok) throw new Error("Notifications unavailable.");
    const page = feed.parse(await response.json()).data;
    if (!page.items.length) break;
    for (const { source, ...row } of page.items)
      rows.push({ ...row, sourceName: source?.name ?? null, sourceKind: source?.kind });
    after = page.nextCursor;
  } while (after && rows.length < unreadLimit);
  return rows.slice(0, unreadLimit);
}

const agentAlerts = z.object({ success: z.literal(true), data: z.array(agentAlert) });

/** The account's agent Needs you items and routines awaiting approval, in every workspace. */
export async function readAgentAlerts(
  options: FeedOptions,
  signal?: AbortSignal,
): Promise<AgentAlert[]> {
  const url = new URL("/api/v1/attention/agent-alerts", options.backend);
  const response = await options.fetchAPI(url.href, { method: "GET", redirect: "error", signal });
  if (!response.ok) throw new Error("Agent alerts unavailable.");
  return agentAlerts.parse(await response.json()).data;
}

const preferences = z.object({ success: z.literal(true), data: accountNotificationPreferences });

/**
 * One read for every caller that asks while it is in flight: message and agent alerts both read the
 * alert settings when the socket becomes ready and on each settings hint. `restart` makes the next
 * caller start a new read, so nobody joins a read that began before a change.
 */
export function sharedRead<T>(read: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return {
    read() {
      if (pending) return pending;
      const started = read().finally(() => {
        if (pending === started) pending = undefined;
      });
      pending = started;
      return started;
    },
    restart() {
      pending = undefined;
    },
  };
}

export async function readAlertPreferences(options: FeedOptions): Promise<AlertPreferences> {
  const url = new URL("/api/v1/notifications/preferences", options.backend);
  const response = await options.fetchAPI(url.href, { method: "GET", redirect: "error" });
  if (!response.ok) throw new Error("Notification settings unavailable.");
  const { preview, sound, flash } = preferences.parse(await response.json()).data;
  return { preview, sound, flash };
}
