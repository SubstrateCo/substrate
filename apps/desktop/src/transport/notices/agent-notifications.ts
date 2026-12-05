import type { AgentAlert } from "@substrate/contracts/attention";
import { agentAlertText, type NoticeTarget } from "@substrate/contracts/notifications/notice";
import type { RealtimeUpdate } from "@substrate/contracts/realtime";

import type { AlertPreferences, NativeAlert } from "./message-notifications.ts";

const defaultPreferences: AlertPreferences = { preview: "hidden", sound: true, flash: "idle" };
const burstLimit = 3;
const burstWindow = 60_000;
const soundWindow = 10_000;

/**
 * Operating system alerts for the account's agent Needs you items and routines awaiting approval,
 * in every workspace. The first read of a session only records what already waits. Each key
 * alerts at most once per session.
 */
export function createAgentNotifications(options: {
  read(): Promise<AgentAlert[]>;
  readPreferences(): Promise<AlertPreferences>;
  sessionKey(): string;
  show(alert: NativeAlert, onClick: () => Promise<void>): () => void;
  open(target: NoticeTarget): void;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  let generation = 0;
  let sessionKey = "";
  let seen = new Set<string>();
  let initialized = false;
  let preferences = defaultPreferences;
  const notices = new Map<string, { dismiss: () => void; keys: Set<string> }>();
  let shownAt: number[] = [];
  let soundAt = -Infinity;
  let work = Promise.resolve();
  let pending: {
    timer: ReturnType<typeof setTimeout>;
    done: () => void;
    promise: Promise<void>;
  } | null = null;
  const current = (epoch: number) => generation === epoch && options.sessionKey() === sessionKey;

  function reset() {
    generation++;
    if (pending) {
      clearTimeout(pending.timer);
      pending.done();
      pending = null;
    }
    sessionKey = "";
    seen = new Set();
    initialized = false;
    shownAt = [];
    for (const notice of notices.values()) notice.dismiss();
    notices.clear();
  }
  function display(
    key: string,
    keys: Set<string>,
    text: { title: string; body: string },
    target: NoticeTarget,
    epoch: number,
  ) {
    const replaced = notices.get(key);
    replaced?.dismiss();
    const quiet = !replaced && now() - soundAt >= soundWindow;
    const silent = !preferences.sound || !quiet;
    if (!silent) soundAt = now();
    const dismiss = options.show(
      { ...text, silent, flash: replaced ? "never" : preferences.flash },
      async () => {
        if (current(epoch)) options.open(target);
      },
    );
    notices.set(key, { dismiss, keys });
    shownAt.push(now());
  }
  async function refreshPreferences(epoch: number) {
    const read = await options.readPreferences().catch(() => null);
    if (read && current(epoch)) preferences = read;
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
          initialized ? null : refreshPreferences(epoch),
        ]);
        if (!current(epoch)) return;
        const present = new Set(rows.map((row) => row.key));
        const arrivals = rows.filter((row) => !seen.has(row.key));
        for (const row of arrivals) seen.add(row.key);
        if (!initialized) {
          initialized = true;
          return;
        }
        for (const [key, notice] of notices) {
          for (const noticeKey of notice.keys)
            if (!present.has(noticeKey)) notice.keys.delete(noticeKey);
          if (notice.keys.size) continue;
          notice.dismiss();
          notices.delete(key);
        }
        const alerting = arrivals.filter((row) => row.alert);
        const newest = alerting.reduce<AgentAlert | undefined>(
          (found, row) => (found && found.createdAt >= row.createdAt ? found : row),
          undefined,
        );
        if (!newest) return;
        shownAt = shownAt.filter((at) => now() - at < burstWindow);
        const burst = alerting.length > 1 || shownAt.length >= burstLimit || notices.has("summary");
        const target: NoticeTarget = { kind: "feed", organizationId: newest.organizationId };
        if (!burst) {
          display(
            newest.key,
            new Set([newest.key]),
            agentAlertText(newest, preferences.preview),
            target,
            epoch,
          );
          return;
        }
        const keys = new Set(alerting.map((row) => row.key));
        for (const [key, notice] of notices) {
          for (const noticeKey of notice.keys) keys.add(noticeKey);
          if (key === "summary") continue;
          notice.dismiss();
          notices.delete(key);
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
    if (event.type === "change" && event.domain === "notification-preferences")
      return refreshPreferences(generation);
    // Activity hints report turn progress, which never changes what needs the owner.
    if (event.type !== "change" || event.domain !== "agent-work" || event.scope === "activity")
      return Promise.resolve();
    if (!pending) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const timer = setTimeout(() => {
        pending = null;
        void reconcile().then(resolve);
      }, 1_000);
      pending = { timer, done: resolve, promise };
    }
    return pending.promise;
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
