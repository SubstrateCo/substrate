import type { NoticeTarget } from "@substrate/contracts/notifications/notice";
import type {
  AccountNotificationPreferences,
  NotificationFlashMode,
} from "@substrate/contracts/notifications/preferences";

import { createNotificationFeed, runNotification } from "../../notifications/work.ts";
import { Effect } from "effect";

export type AlertPreferences = Pick<AccountNotificationPreferences, "preview" | "sound" | "flash">;
export interface NativeAlert {
  title: string;
  body: string;
  silent: boolean;
  flash: NotificationFlashMode;
}

export interface NotifierOptions {
  readPreferences(): Promise<AlertPreferences>;
  sessionKey(): string;
  show(
    alert: NativeAlert,
    onClick: () => Promise<void>,
    organizationId?: string,
  ): (() => void) | undefined;
  open(target: NoticeTarget): void;
  now?: () => number;
}

export function backgroundWorkspaceAlert(
  organizationId: string | undefined,
  active: string | null,
) {
  return Boolean(organizationId && active && organizationId !== active);
}

export function canShowNativeAlert(
  supported: boolean,
  focused: boolean,
  backgroundWorkspace: boolean,
) {
  return supported && (!focused || backgroundWorkspace);
}

const defaultPreferences: AlertPreferences = { preview: "hidden", sound: true, flash: "idle" };
const burstLimit = 3;
const burstWindow = 60_000;
const soundWindow = 10_000;

/**
 * The open operating system alerts of one notifier, by key, with the account's alert settings.
 * Each open alert lists the rows it stands for.
 */
export function nativeAlerts(options: {
  readPreferences(): Promise<AlertPreferences>;
  show: NotifierOptions["show"];
  now: () => number;
}) {
  const open = new Map<string, { dismiss: () => void; ids: Set<string> }>();
  let preferences = defaultPreferences;
  let shownAt: number[] = [];
  let soundAt = -Infinity;
  let preferenceRevision = 0;
  return {
    open,
    preview: () => preferences.preview,
    async refreshPreferences(current: () => boolean) {
      const revision = ++preferenceRevision;
      preferences = { ...preferences, preview: "hidden" };
      const read = await options.readPreferences().catch(() => null);
      if (read && revision === preferenceRevision && current()) preferences = read;
    },
    display(
      key: string,
      ids: Set<string>,
      text: { title: string; body: string },
      click: () => Promise<void>,
    ) {
      const replaced = open.get(key);
      replaced?.dismiss();
      // The operating system plays every alert's sound and never throttles. Only the first alert
      // in a quiet window plays one; an update to an open alert stays silent.
      const quiet = !replaced && options.now() - soundAt >= soundWindow;
      const silent = !preferences.sound || !quiet;
      const dismiss = options.show(
        { ...text, silent, flash: replaced ? "never" : preferences.flash },
        click,
      );
      // Focused windows suppress alerts. They have nothing to retract or rate-limit.
      if (!dismiss) {
        open.delete(key);
        return;
      }
      if (!silent) soundAt = options.now();
      open.set(key, { dismiss, ids });
      shownAt.push(options.now());
    },
    /** Whether the alerts of the last minute reached the limit, so the next ones summarize. */
    saturated() {
      shownAt = shownAt.filter((at) => options.now() - at < burstWindow);
      return shownAt.length >= burstLimit;
    },
    retain(ids: ReadonlySet<string>) {
      for (const [key, alert] of open) {
        for (const id of alert.ids) if (!ids.has(id)) alert.ids.delete(id);
        if (alert.ids.size) continue;
        alert.dismiss();
        open.delete(key);
      }
    },
    summarize(ids: Set<string>) {
      for (const [key, alert] of open) {
        for (const id of alert.ids) ids.add(id);
        if (key === "summary") continue;
        alert.dismiss();
        open.delete(key);
      }
      return ids;
    },
    closeAll() {
      preferenceRevision++;
      preferences = defaultPreferences;
      for (const alert of open.values()) alert.dismiss();
      open.clear();
      shownAt = [];
    },
  };
}

/** One session owns the burst delay and its feed reads. Hints share the first hint's deadline. */
export function createAlertFeed(run: () => Promise<void>) {
  const feed = createNotificationFeed();
  let pending: Promise<void> | undefined;
  const batch = Effect.gen(function* () {
    yield* Effect.sleep(1_000);
    pending = undefined;
    yield* Effect.promise(run);
  });
  return {
    ...feed,
    schedule: () => (pending ??= runNotification(feed.scope, batch)),
  };
}
