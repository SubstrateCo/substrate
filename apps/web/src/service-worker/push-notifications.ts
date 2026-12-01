import type { PushPayload } from "@substrate/contracts/notifications/push";

import { z } from "zod";

const batchWindow = 10_000;
const batchData = z.object({
  count: z.number().int().positive(),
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
    const visible = await registration.getNotifications();
    const recent = visible.flatMap((notification) => {
      const data = notificationData.safeParse(notification.data);
      const batch = data.success ? data.data.batch : null;
      return batch && at >= batch.updatedAt && at - batch.updatedAt < batchWindow
        ? [{ notification, batch }]
        : [];
    });
    const count = 1 + recent.reduce((total, item) => total + item.batch.count, 0);
    const group = recent.every((item) => item.batch.group === payload.tag) ? payload.tag : null;
    const workspace =
      URL.parse(payload.url, "https://substrate.invalid")?.searchParams.get("workspaceId") ?? null;
    const sharedWorkspace = recent.every((item) => item.batch.workspace === workspace)
      ? workspace
      : null;
    const feed = sharedWorkspace
      ? `/notifications?workspaceId=${encodeURIComponent(sharedWorkspace)}`
      : "/notifications";
    const tag = group ?? "substrate:summary";
    await registration.showNotification(
      count === 1 ? payload.title : `${count} new notifications`,
      {
        body: count === 1 ? payload.body : "Open Substrate to see them.",
        tag,
        silent: recent.length > 0,
        renotify: recent.length === 0,
        icon: "/pwa-192x192.png",
        badge: "/notification-badge.png",
        data: {
          url: group === null ? feed : payload.url,
          batch: { count, updatedAt: at, group, workspace: sharedWorkspace },
        },
      },
    );
    // Show the replacement first, so a failed show never removes an existing alert.
    for (const { notification } of recent) if (notification.tag !== tag) notification.close();
  }
  return (payload: PushPayload) => {
    const next = work.then(() => show(payload));
    work = next.catch(() => {});
    return next;
  };
}
