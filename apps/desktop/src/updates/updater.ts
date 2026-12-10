import type {
  DesktopUpdateState,
  DesktopUpdateStatus,
} from "@substrate/contracts/desktop/updates-ipc";

export interface UpdateEngine {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  on(
    event: "update-available" | "update-downloaded",
    listener: (info: { version: string }) => void,
  ): void;
  on(event: "update-not-available", listener: () => void): void;
  on(event: "download-progress", listener: (progress: { percent: number }) => void): void;
  on(event: "error", listener: (error: Error) => void): void;
  checkForUpdates(): Promise<{ downloadPromise?: Promise<string[]> | null } | null>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

export type UpdateInstall = DesktopUpdateStatus["install"];

/** Owner decision D5: once an hour, as VS Code does, plus at start and after sleep or a lock. */
export const updateCheckIntervalMs = 60 * 60 * 1000;

const powerEvents = ["suspend", "resume", "lock-screen", "unlock-screen"] as const;
type PowerEvent = (typeof powerEvents)[number];
export interface UpdatePower {
  on(event: PowerEvent, listener: () => void): void;
  removeListener(event: PowerEvent, listener: () => void): void;
}

/**
 * Windows NSIS and signed macOS releases download and install updates. The release workflow
 * requires macOS signing and notarization and publishes the ZIP that Squirrel.Mac needs.
 */
export function updateInstallMode(platform: NodeJS.Platform, packaged: boolean): UpdateInstall {
  if (!packaged) return "unavailable";
  if (platform === "win32" || platform === "darwin") return "automatic";
  return "unavailable";
}

export function createDesktopUpdater(options: {
  engine: UpdateEngine | undefined;
  install: UpdateInstall;
  appVersion: string;
  releasePage: (version: string) => string;
  onChange: (status: DesktopUpdateStatus) => void;
  onAttention?: (state: Extract<DesktopUpdateState, { status: "available" | "ready" }>) => void;
  openExternal: (url: string) => Promise<void>;
  prepareWindows: () => Promise<void>;
  prepareInstall: () => Promise<void>;
  log: (message: string, error: Error) => void;
  /** Checks pause while the system sleeps or is locked, and catch up when it returns. */
  power?: UpdatePower;
  now?: () => number;
}) {
  const { appVersion, log, onChange } = options;
  const engine = options.install === "unavailable" ? undefined : options.engine;
  const install: UpdateInstall = engine ? options.install : "unavailable";
  let state: DesktopUpdateState = { status: "idle" };
  let pendingCheck: Promise<void> | undefined;
  let installing = false;
  let attentionVersion: string | undefined;
  let downloadedVersion: string | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let started = false;
  let asleep = false;
  let locked = false;
  let checkedAt = Number.NEGATIVE_INFINITY;
  const now = options.now ?? Date.now;

  const status = (): DesktopUpdateStatus => ({ appVersion, install, state });
  function set(next: DesktopUpdateState) {
    state = next;
    onChange(status());
    if (
      (next.status === "available" || next.status === "ready") &&
      next.version !== attentionVersion
    ) {
      attentionVersion = next.version;
      options.onAttention?.(next);
    }
  }

  if (engine) {
    engine.autoDownload = install === "automatic";
    // Every install must pass renderer draft preparation and native shutdown.
    engine.autoInstallOnAppQuit = false;
    engine.on("update-available", ({ version }) => {
      if (installing || state.status === "downloading") return;
      if (version === downloadedVersion) {
        set({ status: "ready", version });
        return;
      }
      set(
        install === "automatic"
          ? { status: "downloading", version, percent: 0 }
          : { status: "available", version },
      );
    });
    engine.on("download-progress", ({ percent }) => {
      if (state.status !== "downloading") return;
      set({
        ...state,
        percent: Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0)),
      });
    });
    engine.on("update-downloaded", ({ version }) => {
      downloadedVersion = version;
      if (!installing) set({ status: "ready", version });
    });
    engine.on("update-not-available", () => {
      if (!installing) set({ status: "current" });
    });
    // A failed check also rejects its promise, and check() reports that. This event alone
    // reports download failures, which happen after the check has finished.
    engine.on("error", (error) => {
      if (pendingCheck) return;
      log("Desktop update failed.", error);
      if (state.status !== "downloading" && !installing) return;
      installing = false;
      set({ status: "error" });
    });
  }

  async function runCheck(manual: boolean) {
    if (!engine) return;
    const previous = state;
    if (manual) set({ status: "checking" });
    try {
      const result = await engine.checkForUpdates();
      // The error event reports download failures.
      result?.downloadPromise?.catch(() => {});
      if (state.status === "checking") set(previous);
    } catch (error) {
      log(
        "Desktop update check failed.",
        error instanceof Error ? error : new Error(String(error)),
      );
      if (!installing) set(manual ? { status: "error" } : previous);
    }
  }

  async function check(manual: boolean) {
    const hasUpdate = state.status === "downloading" || state.status === "ready";
    if (engine && !installing && (!hasUpdate || (manual && state.status === "ready"))) {
      if (!pendingCheck) checkedAt = now();
      pendingCheck ??= runCheck(manual).finally(() => {
        pendingCheck = undefined;
      });
      await pendingCheck;
    }
    return status();
  }

  /** A found update needs no more checks, unless it fails. */
  const found = () => state.status === "available" || state.status === "downloading";

  function schedule() {
    if (timer) clearInterval(timer);
    timer = undefined;
    if (!started || asleep || locked) return;
    timer = setInterval(() => {
      if (!found()) void check(false);
    }, updateCheckIntervalMs);
  }

  const power: Record<PowerEvent, () => void> = {
    suspend: () => {
      asleep = true;
      schedule();
    },
    "lock-screen": () => {
      locked = true;
      schedule();
    },
    resume: () => {
      asleep = false;
      returned();
    },
    "unlock-screen": () => {
      locked = false;
      returned();
    },
  };
  /** Back from sleep or a lock: check once if the last check is an hour old, then hourly. */
  function returned() {
    if (!started || asleep || locked) return;
    if (!found() && now() - checkedAt >= updateCheckIntervalMs) void check(false);
    schedule();
  }

  return {
    status,
    checkForUpdates: () => check(true),
    start() {
      if (!engine || started) return;
      started = true;
      for (const event of powerEvents) options.power?.on(event, power[event]);
      void check(false);
      schedule();
    },
    stop() {
      started = false;
      for (const event of powerEvents) options.power?.removeListener(event, power[event]);
      schedule();
    },
    async installNow() {
      // After a successful call the app quits. A second call would reset electron-updater's
      // guard and start the installer twice, so `installing` stays set unless the install fails.
      if (!engine || install !== "automatic" || installing) return;
      if (state.status !== "ready") return;
      const ready = state;
      installing = true;
      try {
        // Draft consent must remain interactive before the renderer blocks on shutdown.
        await options.prepareWindows();
        set({ status: "installing", version: ready.version });
        await options.prepareInstall();
      } catch (error) {
        log(
          "Desktop shutdown before update failed.",
          error instanceof Error ? error : new Error(String(error)),
        );
        installing = false;
        set(ready);
        return;
      }
      // Silent, then start the new version. The installer keeps the existing install directory.
      // A failure emits the error event before this returns.
      try {
        engine.quitAndInstall(true, true);
      } catch (error) {
        log(
          "Desktop update installation failed.",
          error instanceof Error ? error : new Error(String(error)),
        );
        installing = false;
        set({ status: "error" });
      }
    },
    async openDownloadPage() {
      if (install !== "manual" || state.status !== "available") return;
      await options.openExternal(options.releasePage(state.version));
    },
  };
}
