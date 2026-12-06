import type { NoticeTarget } from "@substrate/contracts/notifications/notice";
import type {
  AccountNotificationPreferences,
  NotificationFlashMode,
} from "@substrate/contracts/notifications/preferences";

export type AlertPreferences = Pick<AccountNotificationPreferences, "preview" | "sound" | "flash">;
export interface NativeAlert {
  title: string;
  body: string;
  silent: boolean;
  flash: NotificationFlashMode;
}

/** What a notifier needs besides its own read. */
export interface NotifierOptions {
  readPreferences(): Promise<AlertPreferences>;
  sessionKey(): string;
  show(alert: NativeAlert, onClick: () => Promise<void>): () => void;
  open(target: NoticeTarget): void;
  now?: () => number;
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
  show(alert: NativeAlert, onClick: () => Promise<void>): () => void;
  now: () => number;
}) {
  const open = new Map<string, { dismiss: () => void; ids: Set<string> }>();
  let preferences = defaultPreferences;
  let shownAt: number[] = [];
  let soundAt = -Infinity;
  return {
    open,
    preview: () => preferences.preview,
    async refreshPreferences(current: () => boolean) {
      const read = await options.readPreferences().catch(() => null);
      if (read && current()) preferences = read;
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
      if (!silent) soundAt = options.now();
      const dismiss = options.show(
        { ...text, silent, flash: replaced ? "never" : preferences.flash },
        click,
      );
      open.set(key, { dismiss, ids });
      shownAt.push(options.now());
    },
    /** Whether the alerts of the last minute reached the limit, so the next ones summarize. */
    saturated() {
      shownAt = shownAt.filter((at) => options.now() - at < burstWindow);
      return shownAt.length >= burstLimit;
    },
    closeAll() {
      for (const alert of open.values()) alert.dismiss();
      open.clear();
      shownAt = [];
    },
  };
}

/** Runs `run` one second after the first call of a burst; every call resolves after that run. */
export function batched(run: () => Promise<void>) {
  let pending: {
    timer: ReturnType<typeof setTimeout>;
    done: () => void;
    promise: Promise<void>;
  } | null = null;
  return {
    schedule() {
      if (!pending) {
        const { promise, resolve } = Promise.withResolvers<void>();
        const timer = setTimeout(() => {
          pending = null;
          void run().then(resolve);
        }, 1_000);
        pending = { timer, done: resolve, promise };
      }
      return pending.promise;
    },
    cancel() {
      if (!pending) return;
      clearTimeout(pending.timer);
      pending.done();
      pending = null;
    },
  };
}
