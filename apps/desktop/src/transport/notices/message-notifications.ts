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

const maxResumeEntries = 64;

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
  const resume = new Map<string, { newest: string; seen: Set<string> }>();
  let feed = createAlertFeed(reconcile);
  let pendingDisplay = Promise.resolve();
  const current = (owner: typeof feed) => feed === owner && options.sessionKey() === sessionKey;
  const resumeKey = () => `${sessionKey}\n${organizationId}`;
  function disconnect() {
    feed.close();
    feed = createAlertFeed(reconcile);
    pendingDisplay = Promise.resolve();
    if (organizationId && initialized) {
      const key = resumeKey();
      resume.delete(key);
      resume.set(key, { newest, seen });
      if (resume.size > maxResumeEntries) {
        const oldest = resume.keys().next().value;
        if (oldest !== undefined) resume.delete(oldest);
      }
    }
    organizationId = null;
    seen = new Set();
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
      if (!current(epoch)) return;
      await feed.refresh(async (signal) => {
        const latest = await options.read(id, signal);
        if (current(epoch) && latest.some((row) => ids.has(row.id) && !row.readAt && row.alert))
          options.open({ kind: "feed", organizationId: id });
      });
    });
  }
  function baseline(id: string, epoch: typeof feed, rows: MessageNotice[]) {
    const since = sessionKey ? resume.get(resumeKey()) : undefined;
    newest = rows.reduce(
      (at, row) => (row.createdAt > at ? row.createdAt : at),
      since?.newest ?? "",
    );
    seen = new Set(newest === since?.newest ? since.seen : []);
    for (const row of rows) if (row.createdAt === newest) seen.add(row.id);
    initialized = true;
    if (since === undefined) return;
    const missed = rows.filter(
      (row) =>
        row.alert &&
        !row.readAt &&
        (row.createdAt > since.newest ||
          (row.createdAt === since.newest && !since.seen.has(row.id))) &&
        noticeTarget(row, id),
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
    pendingDisplay = feed.refresh(async (signal) => {
      const [rows] = await Promise.all([options.read(id, signal), refreshPreferences(epoch)]);
      if (current(epoch)) baseline(id, epoch, rows);
    });
    return pendingDisplay;
  }
  function receive(event: RealtimeUpdate): Promise<void> {
    if (event.type === "status" && event.status === "forbidden") disconnect();
    if (event.type === "change" && (event.domain === "access" || event.domain === "session")) {
      const id = organizationId;
      return connect(id);
    }
    if (event.type === "change" && event.domain === "notification-preferences")
      return refreshPreferences(feed);
    if (event.type !== "change") return Promise.resolve();
    if (event.domain === "attention") {
      if (organizationId && event.workOrganizationId === organizationId) return feed.schedule();
      return Promise.resolve();
    }
    if (event.domain !== "notifications") return Promise.resolve();
    if (!organizationId || event.organizationId !== organizationId) return Promise.resolve();
    if (event.scope === "read" && !groups.size) {
      // An in-flight snapshot can still open the first alert after this hint.
      const epoch = feed;
      return pendingDisplay.then(() => {
        if (groups.size && current(epoch)) return epoch.schedule();
      });
    }
    return feed.schedule();
  }
  function reconcile(): Promise<void> {
    if (!organizationId) return Promise.resolve();
    const id = organizationId;
    const epoch = feed;
    pendingDisplay = feed.refresh(async (signal) => {
      if (!current(epoch)) return;
      const rows = await options.read(id, signal);
      if (!current(epoch)) return;
      if (!initialized) {
        baseline(id, epoch, rows);
        return;
      }
      const unread = new Set<string>();
      const arrivals: MessageNotice[] = [];
      let latestAt = newest;
      const nextSeen = new Set(seen);
      for (const row of rows) {
        if (row.createdAt > latestAt) {
          latestAt = row.createdAt;
          nextSeen.clear();
        }
        if (row.createdAt === latestAt) nextSeen.add(row.id);
        if (row.readAt) continue;
        unread.add(row.id);
        if (seen.has(row.id) || row.createdAt < newest) continue;
        if (row.alert && noticeTarget(row, id)) arrivals.push(row);
      }
      alerts.retain(unread);
      // The feed is newest first. A non-burst batch has only one destination.
      const row = arrivals.at(0);
      const burst =
        row && (alerts.saturated() || arrivals.some((item) => groupOf(item) !== groupOf(row)));
      if (burst) {
        const ids = alerts.summarize(new Set(arrivals.map((row) => row.id)));
        summary(id, epoch, ids, rows);
      } else if (row) {
        const key = groups.has("summary") ? "summary" : groupOf(row);
        const ids = new Set(groups.get(key)?.ids);
        for (const item of arrivals) ids.add(item.id);
        if (key === "summary") {
          summary(id, epoch, ids, rows);
        } else {
          alerts.display(key, ids, preview(rows, ids), async () => {
            if (!current(epoch)) return;
            await feed.refresh(async (signal) => {
              const latest = await options.read(id, signal);
              if (!current(epoch)) return;
              const remaining = latest.find((item) => ids.has(item.id) && !item.readAt);
              const target = remaining && noticeTarget(remaining, id);
              if (target) options.open(target);
            });
          });
        }
      }
      newest = latestAt;
      seen = nextSeen;
    });
    return pendingDisplay;
  }
  return { connect, disconnect, receive, reconcile };
}
