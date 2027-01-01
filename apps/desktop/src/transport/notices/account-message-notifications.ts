import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { createMessageNotifications, type MessageNotice } from "./message-notifications.ts";
import type { NotifierOptions } from "./native-alerts.ts";

export function createAccountMessageNotifications(
  options: NotifierOptions & {
    workspaces(): Promise<string[]>;
    read(organizationId: string, signal: AbortSignal): Promise<MessageNotice[]>;
  },
) {
  const feeds = new Map<string, ReturnType<typeof createMessageNotifications>>();
  const readAt = new Map<string, number>();
  const readingAt = new Map<string, number>();
  let session = "";
  let revision = 0;
  let initialized = false;
  let suspended = false;

  function reset() {
    revision++;
    for (const feed of feeds.values()) feed.disconnect();
    feeds.clear();
    readAt.clear();
    readingAt.clear();
    initialized = false;
    suspended = false;
    session = "";
  }

  async function ready(event?: Extract<RealtimeUpdate, { type: "ready" }>) {
    const key = options.sessionKey();
    if (key !== session) {
      reset();
      session = key;
    }
    if (!key) return;
    if (initialized && !suspended) {
      const now = (options.now ?? Date.now)();
      const changed = new Set(
        event?.replay?.changes
          .filter(
            (change) =>
              change.domain === "attention" &&
              change.workOrganizationId &&
              Math.max(
                readAt.get(change.workOrganizationId) ?? -Infinity,
                readingAt.get(change.workOrganizationId) ?? -Infinity,
              ) <
                now - change.ageMs,
          )
          .map((change) => change.workOrganizationId!) ?? [],
      );
      await Promise.allSettled(
        [...changed].flatMap((id) => {
          const feed = feeds.get(id);
          return feed ? [feed.reconcile()] : [];
        }),
      );
      return;
    }
    const reconnect = suspended;
    const epoch = ++revision;
    let ids: string[];
    try {
      ids = await options.workspaces();
    } catch {
      return;
    }
    if (epoch !== revision || options.sessionKey() !== session) return;
    const eligible = new Set(ids);
    for (const [id, feed] of feeds) {
      if (eligible.has(id)) continue;
      feed.disconnect();
      feeds.delete(id);
      readAt.delete(id);
      readingAt.delete(id);
    }
    const pending: Promise<void>[] = [];
    for (const id of eligible) {
      let feed = feeds.get(id);
      if (!feed) {
        feed = createMessageNotifications({
          ...options,
          read: async (organizationId, signal) => {
            const started = (options.now ?? Date.now)();
            readingAt.set(organizationId, started);
            try {
              const rows = await options.read(organizationId, signal);
              if (!signal.aborted && options.sessionKey() === session)
                readAt.set(organizationId, started);
              return rows;
            } finally {
              if (readingAt.get(organizationId) === started) readingAt.delete(organizationId);
            }
          },
          show: (alert, click) => options.show(alert, click, id),
        });
        feeds.set(id, feed);
        pending.push(Promise.resolve(feed.connect(id)));
      } else if (reconnect) pending.push(Promise.resolve(feed.connect(id)));
    }
    initialized = true;
    suspended = false;
    await Promise.allSettled(pending);
  }

  function suspend() {
    revision++;
    for (const feed of feeds.values()) feed.disconnect();
    suspended = true;
  }

  function disconnect() {
    if (options.sessionKey() !== session) reset();
  }

  async function receive(event: RealtimeUpdate) {
    if (options.sessionKey() !== session) {
      reset();
      return;
    }
    if (event.type === "status" && event.status === "forbidden") {
      reset();
      return;
    }
    if (event.type !== "change") return;
    if (event.domain === "organization" || event.domain === "session") {
      suspend();
      await ready();
      return;
    }
    if (event.domain === "notification-preferences") {
      await Promise.allSettled([...feeds.values()].map((feed) => feed.receive(event)));
      return;
    }
    if (event.domain === "attention") {
      if (event.workOrganizationId) await feeds.get(event.workOrganizationId)?.receive(event);
      return;
    }
    if (event.organizationId) await feeds.get(event.organizationId)?.receive(event);
  }

  return { ready, receive, suspend, disconnect, reset };
}
