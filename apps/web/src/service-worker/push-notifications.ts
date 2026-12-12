import {
  alertCounts,
  alertSummary,
  pushKind,
  type AlertCounts,
  type PushPayload,
} from "@substrate/contracts/notifications/push";

import { z } from "zod";

const batchWindow = 10_000;
const batchData = z.object({
  counts: alertCounts,
  updatedAt: z.number(),
  group: z.string().nullable(),
  workspace: z.string().nullable(),
});
const notificationData = z.object({ batch: batchData });

interface VisibleNotification {
  tag: string;
  data: unknown;
  close(): void;
}

/** Keep batch state on visible notifications, where it survives service worker restarts. */
export function createPushNotifications(
  registration: {
    getNotifications(): Promise<VisibleNotification[]>;
    showNotification(
      title: string,
      options: NotificationOptions & { renotify: boolean },
    ): Promise<void>;
  },
  now = Date.now,
) {
  let work = Promise.resolve();
  async function show(payload: PushPayload) {
    const at = now();
    const visible = payload.kind ? await registration.getNotifications() : [];
    const agent = payload.kind === "agent";
    const recent = visible.flatMap((notification) => {
      const data = notificationData.safeParse(notification.data);
      const batch = data.success ? data.data.batch : null;
      return batch &&
        Boolean(batch.counts.agent) === agent &&
        at >= batch.updatedAt &&
        at - batch.updatedAt < batchWindow
        ? [{ notification, batch }]
        : [];
    });
    const counts: AlertCounts = {};
    if (payload.kind) counts[payload.kind] = 1;
    for (const { batch } of recent) {
      for (const kind of pushKind.options) {
        const count = batch.counts[kind];
        if (count) counts[kind] = (counts[kind] ?? 0) + count;
      }
    }
    const group = recent.every((item) => item.batch.group === payload.tag) ? payload.tag : null;
    const workspace =
      URL.parse(payload.url, "https://substrate.invalid")?.searchParams.get("workspaceId") ?? null;
    const sharedWorkspace = recent.every((item) => item.batch.workspace === workspace)
      ? workspace
      : null;
    const feed = sharedWorkspace
      ? `/notifications?workspaceId=${encodeURIComponent(sharedWorkspace)}`
      : "/notifications";
    const tag = group ?? (agent ? "substrate:agents" : "substrate:summary");
    const text = recent.length ? alertSummary(counts, payload) : payload;
    await registration.showNotification(text.title, {
      body: text.body,
      tag,
      silent: recent.length > 0,
      renotify: recent.length === 0,
      icon: "/pwa-192x192.png",
      badge: "/notification-badge.png",
      data: {
        url: group === null ? feed : payload.url,
        batch: payload.kind
          ? { counts, updatedAt: at, group, workspace: sharedWorkspace }
          : undefined,
      },
    });
    for (const { notification } of recent) if (notification.tag !== tag) notification.close();
  }
  return (payload: PushPayload) => {
    const next = work.then(() => show(payload));
    work = next.catch(() => {});
    return next;
  };
}
