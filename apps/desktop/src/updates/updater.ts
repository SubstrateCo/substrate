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

/** Match the default polling interval of Electron's update-electron-app helper. */
export const updateCheckIntervalMs = 10 * 60 * 1000;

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
  cacheReady?: Promise<void>;
  install: UpdateInstall;
  appVersion: string;
  releasePage: (version: string) => string;
  onChange: (status: DesktopUpdateStatus) => void;
  onAttention?: (state: Extract<DesktopUpdateState, { status: "available" | "ready" }>) => void;
  openExternal: (url: string) => Promise<void>;
  prepareWindows: () => Promise<void>;
  prepareInstall: () => Promise<void>;
  onInstallFailure: () => void;
  log: (message: string, error: Error) => void;
  /** Checks pause while the system sleeps or is locked, and catch up when it returns. */
  power?: UpdatePower;
  now?: () => number;
}) {
  const { appVersion, log, onChange } = options;
  const engine = options.install === "unavailable" ? undefined : options.engine;
  const install: UpdateInstall = engine ? options.install : "unavailable";
  let state: DesktopUpdateState = { status: "idle" };
  let pendingCheck: Promise<boolean> | undefined;
  let pendingDownload: Promise<string[]> | undefined;
  let preparingInstall = false;
  let installing: false | "preparing" | "handoff" = false;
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

  function failHandoff() {
    if (installing !== "handoff") return;
    installing = false;
    try {
      set({ status: "error" });
    } finally {
      options.onInstallFailure();
    }
  }

  if (engine) {
    engine.autoDownload = install === "automatic";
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
    engine.on("error", (error) => {
      if (pendingCheck) return;
      log("Desktop update failed.", error);
      if (state.status === "downloading") set({ status: "error" });
      else failHandoff();
    });
  }

  async function runCheck(manual: boolean) {
    if (!engine) return false;
    const previous = state;
    if (manual) set({ status: "checking" });
    try {
      if (options.cacheReady) await options.cacheReady;
      const result = await engine.checkForUpdates();
      pendingDownload = result?.downloadPromise ?? undefined;
      pendingDownload?.catch(() => {});
      if (state.status === "checking") set(previous);
      return true;
    } catch (error) {
      log(
        "Desktop update check failed.",
        error instanceof Error ? error : new Error(String(error)),
      );
      if (!installing) set(manual ? { status: "error" } : previous);
      return false;
    }
  }

  async function check(manual: boolean) {
    if (engine && !installing && state.status !== "downloading") {
      if (!pendingCheck) checkedAt = now();
      pendingCheck ??= runCheck(manual).finally(() => {
        pendingCheck = undefined;
      });
      return await pendingCheck;
    }
    return false;
  }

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
  /** Back from sleep or a lock: check once if overdue, then resume polling. */
  function returned() {
    if (!started || asleep || locked) return;
    if (!found() && now() - checkedAt >= updateCheckIntervalMs) void check(false);
    schedule();
  }

  return {
    status,
    async checkForUpdates() {
      await check(true);
      return status();
    },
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
      if (!engine || install !== "automatic") return;
      if (installing || preparingInstall) return;
      if (state.status !== "ready") return;
      preparingInstall = true;
      try {
        if (!(await check(true))) {
          set({ status: "error" });
          return;
        }
        try {
          await pendingDownload;
        } catch {
          set({ status: "error" });
          return;
        }
        const ready = status().state;
        if (ready.status !== "ready") return;
        installing = "preparing";
        try {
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
        installing = "handoff";
        try {
          engine.quitAndInstall(true, true);
        } catch (error) {
          log(
            "Desktop update installation failed.",
            error instanceof Error ? error : new Error(String(error)),
          );
          failHandoff();
        }
      } finally {
        preparingInstall = false;
      }
    },
    async openDownloadPage() {
      if (install !== "manual" || state.status !== "available") return;
      await options.openExternal(options.releasePage(state.version));
    },
  };
}
