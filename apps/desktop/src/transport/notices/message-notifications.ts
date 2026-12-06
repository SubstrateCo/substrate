import { alertText, noticeTarget, type NoticeRow } from "@substrate/contracts/notifications/notice";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { batched, nativeAlerts, type NotifierOptions } from "./native-alerts.ts";

export interface MessageNotice extends NoticeRow {
  id: string;
  createdAt: string;
  readAt: string | null;
  alert: boolean;
}

const groupOf = (row: MessageNotice) =>
  row.conversationId ? `conversation:${row.conversationId}` : `entity:${row.entityId}`;

export function createMessageNotifications(
  options: NotifierOptions & { read(organizationId: string): Promise<MessageNotice[]> },
) {
  const alerts = nativeAlerts({ ...options, now: options.now ?? Date.now });
  const groups = alerts.open;
  let generation = 0;
  let organizationId: string | null = null;
  let sessionKey = "";
  let seen = new Set<string>();
  let newest = "";
  let initialized = false;
  const resume = new Map<string, string>();
  let work = Promise.resolve();
  const later = batched(() => reconcile());
  const current = (epoch: number) => generation === epoch && options.sessionKey() === sessionKey;
  const resumeKey = () => `${sessionKey}\n${organizationId}`;
  function disconnect() {
    generation++;
    later.cancel();
    // The feed holds only unread rows, so `newest` is empty when none were unread: every unread
    // row read on return then arrived while away.
    if (organizationId && initialized) resume.set(resumeKey(), newest);
    organizationId = null;
    seen.clear();
    newest = "";
    initialized = false;
    alerts.closeAll();
  }
  function summary(id: string, epoch: number, ids: Set<string>) {
    const count = ids.size;
    alerts.display(
      "summary",
      ids,
      {
        title: count === 1 ? "1 new notification" : `${count} new notifications`,
        body: count === 1 ? "Open Substrate to see it." : "Open Substrate to see them.",
      },
      async () => {
        if (current(epoch)) options.open({ kind: "feed", organizationId: id });
      },
    );
  }
  function baseline(id: string, epoch: number, rows: MessageNotice[]) {
    const since = sessionKey ? resume.get(resumeKey()) : undefined;
    seen = new Set(rows.map((row) => row.id));
    newest = rows.reduce((at, row) => (row.createdAt > at ? row.createdAt : at), "");
    initialized = true;
    if (since === undefined) return;
    const missed = rows.filter(
      (row) => row.alert && !row.readAt && row.createdAt > since && noticeTarget(row, id),
    );
    if (missed.length) summary(id, epoch, new Set(missed.map((row) => row.id)));
  }
  const refreshPreferences = (epoch: number) => alerts.refreshPreferences(() => current(epoch));
  async function connect(id: string | null) {
    disconnect();
    organizationId = id;
    sessionKey = options.sessionKey();
    const epoch = generation;
    if (!id) return;
    work = Promise.all([options.read(id), refreshPreferences(epoch)])
      .then(([rows]) => {
        if (current(epoch)) baseline(id, epoch, rows);
      })
      .catch(() => {});
    await work;
  }
  function receive(event: RealtimeUpdate): Promise<void> {
    if (event.type === "status" && event.status === "forbidden") disconnect();
    if (event.type === "change" && (event.domain === "access" || event.domain === "session")) {
      const id = organizationId;
      return connect(id);
    }
    if (event.type === "change" && event.domain === "notification-preferences")
      return refreshPreferences(generation);
    if (event.type !== "change" || event.domain !== "notifications") return Promise.resolve();
    if (!organizationId || event.organizationId !== organizationId) return Promise.resolve();
    // A read brings nothing new; it matters only to retract an alert that is open.
    if (event.scope === "read" && !groups.size) return Promise.resolve();
    return later.schedule();
  }
  function reconcile(): Promise<void> {
    if (!organizationId) return Promise.resolve();
    const id = organizationId;
    const epoch = generation;
    work = work
      .then(async () => {
        if (!current(epoch)) return;
        const rows = await options.read(id);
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
          summary(id, epoch, ids);
        } else {
          const batches = new Map<string, { row: MessageNotice; ids: Set<string> }>();
          for (const row of arrivals) {
            const key = groups.has("summary") ? "summary" : groupOf(row);
            const ids = batches.get(key)?.ids ?? new Set(groups.get(key)?.ids ?? []);
            batches.set(key, { row, ids: ids.add(row.id) });
          }
          for (const [key, { row, ids }] of batches) {
            if (key === "summary") {
              summary(id, epoch, ids);
              continue;
            }
            const target = noticeTarget(row, id)!;
            alerts.display(key, ids, alertText(row, ids.size, alerts.preview()), async () => {
              if (!current(epoch)) return;
              const latest = await options.read(id);
              if (current(epoch) && latest.some((item) => item.id === row.id)) options.open(target);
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
      })
      .catch(() => {});
    return work;
  }
  return { connect, disconnect, receive, reconcile };
}
