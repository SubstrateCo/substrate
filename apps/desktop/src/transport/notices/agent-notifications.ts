import type { AgentAlert } from "@substrate/contracts/attention";
import { agentAlertText, type NoticeTarget } from "@substrate/contracts/notifications/notice";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import { batched, nativeAlerts, type NotifierOptions } from "./native-alerts.ts";

/**
 * Operating system alerts for the account's agent Needs you items and routines awaiting approval,
 * in every workspace. The first read of a session only records what already waits. Each key
 * alerts at most once per session.
 */
export function createAgentNotifications(
  options: NotifierOptions & { read(): Promise<AgentAlert[]> },
) {
  const alerts = nativeAlerts({ ...options, now: options.now ?? Date.now });
  let generation = 0;
  let sessionKey = "";
  let seen = new Set<string>();
  let initialized = false;
  let work = Promise.resolve();
  const later = batched(() => reconcile());
  const current = (epoch: number) => generation === epoch && options.sessionKey() === sessionKey;

  function reset() {
    generation++;
    later.cancel();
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
    epoch: number,
  ) {
    alerts.display(key, keys, text, async () => {
      if (current(epoch)) options.open(target);
    });
  }
  function reconcile(): Promise<void> {
    work = work
      .then(async () => {
        if (options.sessionKey() !== sessionKey) {
          reset();
          sessionKey = options.sessionKey();
        }
        const epoch = generation;
        if (!sessionKey) return;
        const [rows] = await Promise.all([
          options.read(),
          initialized ? null : alerts.refreshPreferences(() => current(epoch)),
        ]);
        if (!current(epoch)) return;
        const present = new Set(rows.map((row) => row.key));
        const arrivals = rows.filter((row) => !seen.has(row.key));
        for (const row of arrivals) seen.add(row.key);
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
        display(
          "summary",
          keys,
          {
            title: count === 1 ? "1 agent item needs you" : `${count} agent items need you`,
            body: count === 1 ? "Open Substrate to see it." : "Open Substrate to see them.",
          },
          target,
          epoch,
        );
      })
      .catch(() => {});
    return work;
  }
  function receive(event: RealtimeUpdate): Promise<void> {
    if (event.type === "change" && event.domain === "notification-preferences") {
      const epoch = generation;
      return alerts.refreshPreferences(() => current(epoch));
    }
    // Activity hints report turn progress, which never changes what needs the owner.
    if (event.type !== "change" || event.domain !== "agent-work" || event.scope === "activity")
      return Promise.resolve();
    return later.schedule();
  }
  /**
   * The renderer disconnects realtime for every workspace switch. Alerts belong to the account, so
   * only a sign-out or another account ends the session.
   */
  function disconnect() {
    if (options.sessionKey() !== sessionKey) reset();
  }
  return { receive, reconcile, disconnect };
}
