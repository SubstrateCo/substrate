import { alertText, noticeTarget, type NoticeRow } from "@substrate/contracts/notifications/notice";
import { alertSummary, type AlertCounts } from "@substrate/contracts/notifications/push";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { createAlertFeed, nativeAlerts, type NotifierOptions } from "./native-alerts.ts";

export interface MessageNotice extends NoticeRow {
  id: string;
  createdAt: string;
  readAt: string | null;
  alert: boolean;
}

const groupOf = (row: MessageNotice) =>
  row.conversationId ? `conversation:${row.conversationId}` : `entity:${row.entityId}`;

export function createMessageNotifications(
  options: NotifierOptions & {
    read(organizationId: string, signal: AbortSignal): Promise<MessageNotice[]>;
  },
) {
  const alerts = nativeAlerts({ ...options, now: options.now ?? Date.now });
  const groups = alerts.open;
  let organizationId: string | null = null;
  let sessionKey = "";
  let seen = new Set<string>();
  let newest = "";
  let initialized = false;
  const resume = new Map<string, string>();
  let feed = createAlertFeed(reconcile);
  const current = (owner: typeof feed) => feed === owner && options.sessionKey() === sessionKey;
  const resumeKey = () => `${sessionKey}\n${organizationId}`;
  function disconnect() {
    feed.close();
    feed = createAlertFeed(reconcile);
    if (organizationId && initialized) resume.set(resumeKey(), newest);
    organizationId = null;
    seen.clear();
    newest = "";
    initialized = false;
    alerts.closeAll();
  }
  function preview(rows: MessageNotice[], ids: Set<string>) {
    const included = rows.filter((row) => ids.has(row.id) && !row.readAt && row.alert);
    const latest = alertText(included[0]!, alerts.preview());
    if (included.length === 1) return latest;
    const counts: AlertCounts = {};
    for (const { kind } of included) counts[kind] = (counts[kind] ?? 0) + 1;
    return alertSummary(counts, latest);
  }
  function summary(id: string, epoch: typeof feed, ids: Set<string>, rows: MessageNotice[]) {
    alerts.display("summary", ids, preview(rows, ids), async () => {
      if (current(epoch)) options.open({ kind: "feed", organizationId: id });
    });
  }
  function baseline(id: string, epoch: typeof feed, rows: MessageNotice[]) {
    const since = sessionKey ? resume.get(resumeKey()) : undefined;
    seen = new Set(rows.map((row) => row.id));
    newest = rows.reduce((at, row) => (row.createdAt > at ? row.createdAt : at), "");
    initialized = true;
    if (since === undefined) return;
    const missed = rows.filter(
      (row) => row.alert && !row.readAt && row.createdAt > since && noticeTarget(row, id),
    );
    if (missed.length) summary(id, epoch, new Set(missed.map((row) => row.id)), missed);
  }
  const refreshPreferences = (epoch: typeof feed) =>
    alerts.refreshPreferences(() => current(epoch));
  async function connect(id: string | null) {
    disconnect();
    organizationId = id;
    sessionKey = options.sessionKey();
    const epoch = feed;
    if (!id) return;
    await feed.refresh(async (signal) => {
      const [rows] = await Promise.all([options.read(id, signal), refreshPreferences(epoch)]);
      if (current(epoch)) baseline(id, epoch, rows);
    });
  }
  function receive(event: RealtimeUpdate): Promise<void> {
    if (event.type === "status" && event.status === "forbidden") disconnect();
    if (event.type === "change" && (event.domain === "access" || event.domain === "session")) {
      const id = organizationId;
      return connect(id);
    }
    if (event.type === "change" && event.domain === "notification-preferences")
      return refreshPreferences(feed);
    if (event.type !== "change" || event.domain !== "notifications") return Promise.resolve();
    if (!organizationId || event.organizationId !== organizationId) return Promise.resolve();
    if (event.scope === "read" && !groups.size) return Promise.resolve();
    return feed.schedule();
  }
  function reconcile(): Promise<void> {
    if (!organizationId) return Promise.resolve();
    const id = organizationId;
    const epoch = feed;
    return feed.refresh(async (signal) => {
      if (!current(epoch)) return;
      const rows = await options.read(id, signal);
      if (!current(epoch)) return;
      if (!initialized) {
        baseline(id, epoch, rows);
        return;
      }
      const unread = new Set(rows.flatMap((row) => (row.readAt ? [] : [row.id])));
      const arrivals = [...rows]
        .reverse()
        .filter((row) => !seen.has(row.id) && row.createdAt >= newest)
        .filter((row) => row.alert && !row.readAt && noticeTarget(row, id));
      const saturated = alerts.saturated();
      const burst = new Set(arrivals.map(groupOf)).size > 1 || (arrivals.length > 0 && saturated);
      if (burst) {
        const ids = new Set(arrivals.map((row) => row.id));
        for (const [key, group] of groups) {
          for (const groupId of group.ids) if (unread.has(groupId)) ids.add(groupId);
          if (key !== "summary") {
            group.dismiss();
            groups.delete(key);
          }
        }
        summary(id, epoch, ids, rows);
      } else {
        const batches = new Map<string, { row: MessageNotice; ids: Set<string> }>();
        for (const row of arrivals) {
          const key = groups.has("summary") ? "summary" : groupOf(row);
          const ids = batches.get(key)?.ids ?? new Set(groups.get(key)?.ids ?? []);
          batches.set(key, { row, ids: ids.add(row.id) });
        }
        for (const [key, { row, ids }] of batches) {
          if (key === "summary") {
            summary(id, epoch, ids, rows);
            continue;
          }
          const target = noticeTarget(row, id)!;
          alerts.display(key, ids, preview(rows, ids), async () => {
            if (!current(epoch)) return;
            await feed.refresh(async (signal) => {
              const latest = await options.read(id, signal);
              if (current(epoch) && latest.some((item) => item.id === row.id)) options.open(target);
            });
          });
        }
      }
      for (const [key, group] of groups) {
        for (const groupId of group.ids) if (!unread.has(groupId)) group.ids.delete(groupId);
        if (group.ids.size) continue;
        group.dismiss();
        groups.delete(key);
      }
      newest = rows.reduce((at, row) => (row.createdAt > at ? row.createdAt : at), newest);
      seen = new Set(rows.map((row) => row.id));
    });
  }
  return { connect, disconnect, receive, reconcile };
}
