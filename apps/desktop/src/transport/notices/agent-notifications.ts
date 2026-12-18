import type { AgentAlert } from "@substrate/contracts/attention";
import { agentAlertText, type NoticeTarget } from "@substrate/contracts/notifications/notice";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { createAlertFeed, nativeAlerts, type NotifierOptions } from "./native-alerts.ts";

/**
 * Operating system alerts for the account's agent Needs you items and routines awaiting approval,
 * in every workspace. The first read of a session only records what already waits. Each key
 * alerts at most once per session.
 */
const maxSeenKeys = 2_000;

export function createAgentNotifications(
  options: NotifierOptions & { read(signal: AbortSignal): Promise<AgentAlert[]> },
) {
  const alerts = nativeAlerts({ ...options, now: options.now ?? Date.now });
  let sessionKey = "";
  let seen = new Set<string>();
  let initialized = false;
  let feed = createAlertFeed(reconcile);
  const current = (owner: typeof feed) => feed === owner && options.sessionKey() === sessionKey;

  function reset() {
    feed.close();
    feed = createAlertFeed(reconcile);
    sessionKey = "";
    seen = new Set();
    initialized = false;
    alerts.closeAll();
  }
  function display(
    key: string,
    keys: Set<string>,
    text: { title: string; body: string },
    target: NoticeTarget,
    epoch: typeof feed,
  ) {
    alerts.display(key, keys, text, async () => {
      if (current(epoch)) options.open(target);
    });
  }
  function reconcile(): Promise<void> {
    if (options.sessionKey() !== sessionKey) {
      reset();
      sessionKey = options.sessionKey();
    }
    const epoch = feed;
    if (!sessionKey) return Promise.resolve();
    return feed.refresh(async (signal) => {
      if (!current(epoch)) return;
      const [rows] = await Promise.all([
        options.read(signal),
        initialized ? null : alerts.refreshPreferences(() => current(epoch)),
      ]);
      if (!current(epoch)) return;
      const present = new Set(rows.map((row) => row.key));
      const arrivals = rows.filter((row) => !seen.has(row.key));
      for (const row of arrivals) seen.add(row.key);
      if (seen.size > maxSeenKeys) {
        for (const key of seen) {
          if (seen.size <= maxSeenKeys) break;
          if (!present.has(key)) seen.delete(key);
        }
      }
      if (!initialized) {
        initialized = true;
        return;
      }
      for (const [key, notice] of alerts.open) {
        for (const noticeKey of notice.ids)
          if (!present.has(noticeKey)) notice.ids.delete(noticeKey);
        if (notice.ids.size) continue;
        notice.dismiss();
        alerts.open.delete(key);
      }
      const alerting = arrivals.filter((row) => row.alert);
      const newest = alerting.reduce<AgentAlert | undefined>(
        (found, row) => (found && found.createdAt >= row.createdAt ? found : row),
        undefined,
      );
      if (!newest) return;
      const saturated = alerts.saturated();
      const burst = alerting.length > 1 || saturated || alerts.open.has("summary");
      const target: NoticeTarget = { kind: "feed", organizationId: newest.organizationId };
      if (!burst) {
        display(
          newest.key,
          new Set([newest.key]),
          agentAlertText(newest, alerts.preview()),
          target,
          epoch,
        );
        return;
      }
      const keys = new Set(alerting.map((row) => row.key));
      for (const [key, notice] of alerts.open) {
        for (const noticeKey of notice.ids) keys.add(noticeKey);
        if (key === "summary") continue;
        notice.dismiss();
        alerts.open.delete(key);
      }
      const count = keys.size;
      const latest = agentAlertText(newest, alerts.preview());
      display(
        "summary",
        keys,
        {
          title: count === 1 ? "1 agent item needs you" : `${count} agent items need you`,
          body: alerts.preview() === "full" ? `${latest.title}: ${latest.body}` : latest.title,
        },
        target,
        epoch,
      );
    });
  }
  function receive(event: RealtimeUpdate): Promise<void> {
    if (event.type === "status" && event.status === "forbidden") reset();
    if (event.type === "change" && event.domain === "notification-preferences") {
      const epoch = feed;
      return alerts.refreshPreferences(() => current(epoch));
    }
    if (
      event.type !== "change" ||
      event.domain !== "agent-work" ||
      event.scope === "activity" ||
      event.scope === "host"
    )
      return Promise.resolve();
    return feed.schedule();
  }
  /**
   * The renderer disconnects realtime for every workspace switch. Alerts belong to the account, so
   * only a sign-out or another account ends the session.
   */
  function disconnect() {
    if (options.sessionKey() !== sessionKey) reset();
  }
  return { receive, reconcile, disconnect, reset };
}
