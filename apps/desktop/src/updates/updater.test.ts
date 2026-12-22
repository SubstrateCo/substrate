import type { DesktopUpdateStatus } from "@substrate/contracts/desktop/updates-ipc";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import {
  createDesktopUpdater,
  updateCheckIntervalMs,
  updateInstallMode,
  type UpdateInstall,
  type UpdatePower,
} from "./updater.ts";
import { afterEach, describe, expect, test, vi } from "bun:test";
import { EventEmitter } from "node:events";

class FakeEngine extends EventEmitter {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  checks = 0;
  installs: [boolean | undefined, boolean | undefined][] = [];
  nextCheck: () => Promise<{ downloadPromise?: Promise<string[]> | null } | null> = async () =>
    null;
  checkForUpdates() {
    this.checks++;
    return this.nextCheck();
  }
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean) {
    this.installs.push([isSilent, isForceRunAfter]);
  }
}

function setup(
  install: UpdateInstall,
  prepareInstall?: () => Promise<void>,
  power?: UpdatePower,
  prepareWindows: () => Promise<void> = async () => {},
  cacheReady?: Promise<void>,
) {
  const engine = new FakeEngine();
  const changes: DesktopUpdateStatus[] = [];
  const opened: string[] = [];
  const attention: string[] = [];
  const steps: string[] = [];
  const errors: { message: string; error: Error }[] = [];
  const updater = createDesktopUpdater({
    engine,
    cacheReady,
    install,
    appVersion: "0.1.0",
    releasePage: (version) => `https://github.com/acme/releases/releases/tag/v${version}`,
    onChange: (status) => changes.push(status),
    onAttention: (state) => attention.push(`${state.status}:${state.version}`),
    openExternal: async (url) => {
      opened.push(url);
    },
    prepareWindows,
    prepareInstall: async () => {
      steps.push("shutdown");
      await prepareInstall?.();
    },
    log: (message, error) => errors.push({ message, error }),
    power,
  });
  engine.quitAndInstall = (isSilent, isForceRunAfter) => {
    steps.push("install");
    engine.installs.push([isSilent, isForceRunAfter]);
  };
  return { engine, updater, changes, opened, attention, steps, errors };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("updateInstallMode", () => {
  test("installs on packaged Windows and macOS, and never runs unpackaged", () => {
    expect(updateInstallMode("win32", true)).toBe("automatic");
    expect(updateInstallMode("darwin", true)).toBe("automatic");
    expect(updateInstallMode("linux", true)).toBe("unavailable");
    expect(updateInstallMode("win32", false)).toBe("unavailable");
    expect(updateInstallMode("darwin", false)).toBe("unavailable");
  });
});

describe("Windows updates", () => {
  test("startup and manual download checks wait for the previous installer cleanup", async () => {
    const cleanup = Promise.withResolvers<void>();
    const { engine, updater } = setup(
      "automatic",
      undefined,
      undefined,
      undefined,
      cleanup.promise,
    );
    updater.start();
    try {
      const check = updater.checkForUpdates();
      expect(engine.checks).toBe(0);
      cleanup.resolve();
      await check;
      expect(engine.checks).toBe(1);
    } finally {
      cleanup.resolve();
      updater.stop();
    }
  });

  test("draft consent completes before restart progress blocks the renderer", async () => {
    const consent = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    const { engine, updater, steps, changes } = setup("automatic", undefined, undefined, () => {
      requested.resolve();
      return consent.promise;
    });
    engine.emit("update-downloaded", { version: "0.2.0" });
    const installing = updater.installNow();
    try {
      await requested.promise;
      expect(updater.status().state).toEqual({ status: "ready", version: "0.2.0" });
      expect(steps).toEqual([]);
      engine.emit("update-not-available");
      await updater.installNow();
      await updater.checkForUpdates();
      expect(engine.installs).toEqual([]);
      expect(engine.checks).toBe(1);
    } finally {
      consent.resolve();
      await installing;
    }
    expect(changes.at(-1)?.state).toEqual({ status: "installing", version: "0.2.0" });
    expect(steps).toEqual(["shutdown", "install"]);
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("refused draft consent never starts shutdown or restart progress", async () => {
    const { engine, updater, steps, changes } = setup(
      "automatic",
      undefined,
      undefined,
      async () => {
        throw new Error("Keep drafts.");
      },
    );
    engine.emit("update-downloaded", { version: "0.2.0" });
    await updater.installNow();
    expect(updater.status().state).toEqual({ status: "ready", version: "0.2.0" });
    expect(changes.some(({ state }) => state.status === "installing")).toBe(false);
    expect(steps).toEqual([]);
    expect(engine.installs).toEqual([]);
  });

  test("refused draft preparation keeps the update ready and never installs", async () => {
    const { engine, updater } = setup("automatic", async () => {
      throw new Error("Draft preparation refused.");
    });
    engine.emit("update-downloaded", { version: "0.2.0" });
    await updater.installNow();
    expect(engine.installs).toEqual([]);
    expect(updater.status().state).toEqual({ status: "ready", version: "0.2.0" });
    expect(engine.autoInstallOnAppQuit).toBe(false);
  });

  test("failed shutdown can be retried without skipping draft consent", async () => {
    let attempts = 0;
    let consents = 0;
    const { engine, updater, steps } = setup(
      "automatic",
      async () => {
        if (++attempts === 1) throw new Error("Shutdown refused.");
      },
      undefined,
      async () => {
        consents++;
      },
    );
    engine.emit("update-downloaded", { version: "0.2.0" });
    await updater.installNow();
    expect(updater.status().state).toEqual({ status: "ready", version: "0.2.0" });
    expect(engine.installs).toEqual([]);
    await updater.installNow();
    expect(consents).toBe(2);
    expect(steps).toEqual(["shutdown", "shutdown", "install"]);
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("a manual recheck replaces an insufficient downloaded release", async () => {
    const { engine, updater } = setup("automatic");
    engine.emit("update-downloaded", { version: "0.2.0" });
    engine.nextCheck = async () => {
      engine.emit("update-available", { version: "0.3.0" });
      return null;
    };
    await updater.checkForUpdates();
    expect(engine.checks).toBe(1);
    expect(updater.status().state).toEqual({
      status: "downloading",
      version: "0.3.0",
      percent: 0,
    });
  });

  test("restart checks for the latest release and waits for its download before shutdown", async () => {
    vi.useFakeTimers();
    const download = Promise.withResolvers<string[]>();
    const { engine, updater, steps, changes } = setup("automatic");
    engine.emit("update-downloaded", { version: "0.2.0" });
    engine.nextCheck = async () => {
      engine.emit("update-available", { version: "0.5.0" });
      return { downloadPromise: download.promise };
    };
    const installing = updater.installNow();
    try {
      await advanceTimersAsync();
      expect(engine.checks).toBe(1);
      expect(updater.status().state).toEqual({
        status: "downloading",
        version: "0.5.0",
        percent: 0,
      });
      expect(steps).toEqual([]);
      await updater.installNow();
      expect(engine.checks).toBe(1);
      expect(engine.installs).toEqual([]);
      engine.emit("update-downloaded", { version: "0.5.0" });
    } finally {
      download.resolve([]);
      await installing;
    }
    expect(changes.at(-1)?.state).toEqual({ status: "installing", version: "0.5.0" });
    expect(steps).toEqual(["shutdown", "install"]);
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("restart does not install a cached release when the latest check fails", async () => {
    const { engine, updater, steps } = setup("automatic");
    engine.emit("update-downloaded", { version: "0.2.0" });
    engine.nextCheck = async () => {
      throw new Error("Offline.");
    };
    await updater.installNow();
    expect(engine.checks).toBe(1);
    expect(updater.status().state).toEqual({ status: "error" });
    expect(steps).toEqual([]);
    expect(engine.installs).toEqual([]);
  });

  test("restart does not install a cached release when the latest download fails", async () => {
    const { engine, updater, steps } = setup("automatic");
    engine.emit("update-downloaded", { version: "0.2.0" });
    engine.nextCheck = async () => {
      engine.emit("update-available", { version: "0.5.0" });
      return { downloadPromise: Promise.reject(new Error("Download interrupted.")) };
    };
    await updater.installNow();
    expect(updater.status().state).toEqual({ status: "error" });
    expect(steps).toEqual([]);
    expect(engine.installs).toEqual([]);
  });

  test("a recheck of the same downloaded release stays ready without another download event", async () => {
    const { engine, updater } = setup("automatic");
    engine.emit("update-downloaded", { version: "0.2.0" });
    engine.nextCheck = async () => {
      engine.emit("update-available", { version: "0.2.0" });
      return null;
    };
    await updater.checkForUpdates();
    expect(engine.checks).toBe(1);
    expect(updater.status().state).toEqual({ status: "ready", version: "0.2.0" });
    await updater.installNow();
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("background checks replace a ready update with the latest release before installing", async () => {
    vi.useFakeTimers();
    const { engine, updater } = setup("automatic");
    updater.start();
    try {
      await advanceTimersAsync();
      engine.emit("update-downloaded", { version: "0.2.0" });
      engine.nextCheck = async () => {
        engine.emit("update-available", { version: "0.5.0" });
        return null;
      };
      vi.advanceTimersByTime(updateCheckIntervalMs);
      await advanceTimersAsync();
      expect(engine.checks).toBe(2);
      expect(updater.status().state).toEqual({
        status: "downloading",
        version: "0.5.0",
        percent: 0,
      });
      await updater.installNow();
      expect(engine.installs).toEqual([]);
      engine.emit("update-downloaded", { version: "0.5.0" });
      expect(updater.status().state).toEqual({ status: "ready", version: "0.5.0" });
      await updater.installNow();
      expect(engine.installs).toEqual([[true, true]]);
    } finally {
      updater.stop();
    }
  });

  test("failed background checks keep the downloaded update ready to install", async () => {
    vi.useFakeTimers();
    const { engine, updater } = setup("automatic");
    updater.start();
    try {
      await advanceTimersAsync();
      engine.emit("update-downloaded", { version: "0.2.0" });
      engine.nextCheck = async () => {
        throw new Error("Offline.");
      };
      vi.advanceTimersByTime(updateCheckIntervalMs);
      await advanceTimersAsync();
      expect(engine.checks).toBe(2);
      expect(updater.status().state).toEqual({ status: "ready", version: "0.2.0" });
      await updater.installNow();
      expect(engine.installs).toEqual([]);
      expect(updater.status().state).toEqual({ status: "error" });
      engine.nextCheck = async () => {
        engine.emit("update-available", { version: "0.2.0" });
        return null;
      };
      await updater.checkForUpdates();
      await updater.installNow();
      expect(engine.installs).toEqual([[true, true]]);
    } finally {
      updater.stop();
    }
  });

  test("announces restart while shutdown is pending and ignores late update events", async () => {
    const shutdown = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    const { engine, updater, changes } = setup("automatic", () => {
      requested.resolve();
      return shutdown.promise;
    });
    engine.emit("update-downloaded", { version: "0.2.0" });
    const installing = updater.installNow();
    try {
      await requested.promise;
      expect(changes.at(-1)?.state).toEqual({ status: "installing", version: "0.2.0" });
      expect(engine.installs).toEqual([]);
      engine.emit("update-not-available");
      engine.emit("update-downloaded", { version: "0.2.0" });
      await updater.checkForUpdates();
      await updater.installNow();
      expect(updater.status().state).toEqual({ status: "installing", version: "0.2.0" });
      expect(engine.checks).toBe(1);
    } finally {
      shutdown.resolve();
      await installing;
    }
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("an installer exception clears restart progress and reports the failure", async () => {
    const { engine, updater } = setup("automatic");
    engine.emit("update-downloaded", { version: "0.2.0" });
    engine.quitAndInstall = () => {
      throw new Error("installer unavailable");
    };
    await updater.installNow();
    expect(updater.status().state).toEqual({ status: "error" });
  });

  test("a synchronous installer error permits a later retry", async () => {
    const { engine, updater, errors } = setup("automatic");
    const install = engine.quitAndInstall.bind(engine);
    const error = new Error("Installer unavailable.");
    engine.quitAndInstall = () => {
      engine.emit("error", error);
    };
    engine.emit("update-downloaded", { version: "0.2.0" });
    await updater.installNow();
    expect(updater.status().state).toEqual({ status: "error" });
    expect(errors).toEqual([{ message: "Desktop update failed.", error }]);
    expect(engine.installs).toEqual([]);

    engine.quitAndInstall = install;
    engine.emit("update-downloaded", { version: "0.2.0" });
    await updater.installNow();
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("restart waits for an in-flight check and does not shut down if it fails", async () => {
    const check = Promise.withResolvers<null>();
    const { engine, updater, steps } = setup("automatic");
    engine.nextCheck = () => check.promise;
    const checking = updater.checkForUpdates();
    engine.emit("update-downloaded", { version: "0.2.0" });
    const installing = updater.installNow();
    expect(steps).toEqual([]);
    check.reject(new Error("check disconnected"));
    await checking;
    await installing;
    expect(engine.checks).toBe(1);
    expect(updater.status().state).toEqual({ status: "error" });
    expect(steps).toEqual([]);
    expect(engine.installs).toEqual([]);
  });

  test("download progress leads to a ready update that installs after shutdown", async () => {
    const { engine, updater, steps, attention } = setup("automatic");
    expect(engine.autoDownload).toBe(true);
    expect(engine.autoInstallOnAppQuit).toBe(false);
    engine.emit("update-available", { version: "0.2.0" });
    engine.emit("download-progress", { percent: 42.5 });
    expect(updater.status().state).toEqual({
      status: "downloading",
      version: "0.2.0",
      percent: 42.5,
    });
    engine.emit("update-downloaded", { version: "0.2.0" });
    expect(updater.status().state).toEqual({ status: "ready", version: "0.2.0" });
    expect(attention).toEqual(["ready:0.2.0"]);

    await updater.installNow();
    await updater.installNow();
    expect(steps).toEqual(["shutdown", "install"]);
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("a failed download shows an error", () => {
    const { engine, updater } = setup("automatic");
    engine.emit("update-available", { version: "0.2.0" });
    engine.emit("error", new Error("network"));
    expect(updater.status().state).toEqual({ status: "error" });
  });

  test("does not check again or install before a download is ready", async () => {
    const { engine, updater } = setup("automatic");
    engine.emit("update-available", { version: "0.2.0" });
    await updater.checkForUpdates();
    await updater.installNow();
    expect(engine.checks).toBe(0);
    expect(engine.installs).toEqual([]);
  });
});

describe("macOS updates", () => {
  test("downloads the update and installs after draft preparation without opening a browser", async () => {
    const { engine, updater, opened, steps, attention } = setup(updateInstallMode("darwin", true));
    expect(engine.autoDownload).toBe(true);
    expect(engine.autoInstallOnAppQuit).toBe(false);
    engine.emit("update-available", { version: "0.3.0" });
    engine.emit("download-progress", { percent: 50 });
    expect(updater.status().state).toEqual({
      status: "downloading",
      version: "0.3.0",
      percent: 50,
    });
    await updater.installNow();
    expect(engine.installs).toEqual([]);
    engine.emit("update-downloaded", { version: "0.3.0" });
    expect(updater.status().state).toEqual({ status: "ready", version: "0.3.0" });
    expect(attention).toEqual(["ready:0.3.0"]);
    await updater.openDownloadPage();
    await updater.installNow();
    expect(opened).toEqual([]);
    expect(steps).toEqual(["shutdown", "install"]);
    expect(engine.installs).toEqual([[true, true]]);
  });

  test("asks for attention once per version", () => {
    const { engine, attention } = setup(updateInstallMode("darwin", true));
    engine.emit("update-downloaded", { version: "0.3.0" });
    engine.emit("update-downloaded", { version: "0.3.0" });
    engine.emit("update-downloaded", { version: "0.3.1" });
    expect(attention).toEqual(["ready:0.3.0", "ready:0.3.1"]);
  });
});

describe("checks", () => {
  test("a failed check reported by both event and promise is logged once", async () => {
    const { engine, updater, errors } = setup("automatic");
    const check = Promise.withResolvers<null>();
    const error = new Error("Feed unavailable.");
    engine.nextCheck = () => check.promise;
    const checking = updater.checkForUpdates();
    engine.emit("error", error);
    check.reject(error);
    await checking;
    expect(errors).toEqual([{ message: "Desktop update check failed.", error }]);
    expect(updater.status().state).toEqual({ status: "error" });
  });

  test("a download failure after the check completes is reported through its event", async () => {
    const { engine, updater, errors } = setup("automatic");
    const download = Promise.withResolvers<string[]>();
    const error = new Error("Download interrupted.");
    engine.nextCheck = async () => {
      engine.emit("update-available", { version: "0.2.0" });
      return { downloadPromise: download.promise };
    };
    await updater.checkForUpdates();
    expect(updater.status().state.status).toBe("downloading");
    engine.emit("error", error);
    download.reject(error);
    await Promise.resolve();
    expect(updater.status().state).toEqual({ status: "error" });
    expect(errors).toEqual([{ message: "Desktop update failed.", error }]);
  });

  test("a manual check shows progress, then the result", async () => {
    const { engine, updater, changes } = setup("manual");
    engine.nextCheck = async () => {
      engine.emit("update-not-available");
      return null;
    };
    const status = await updater.checkForUpdates();
    expect(changes.map((change) => change.state.status)).toEqual(["checking", "current"]);
    expect(status).toEqual({
      appVersion: "0.1.0",
      install: "manual",
      state: { status: "current" },
    });
  });

  test("a failed manual check shows an error, but a failed background check stays quiet", async () => {
    const { engine, updater } = setup("manual");
    engine.nextCheck = async () => {
      engine.emit("error", new Error("offline"));
      throw new Error("offline");
    };
    await updater.checkForUpdates();
    expect(updater.status().state).toEqual({ status: "error" });

    engine.emit("update-available", { version: "0.3.0" });
    vi.useFakeTimers();
    updater.start();
    await advanceTimersAsync();
    expect(engine.checks).toBe(2);
    expect(updater.status().state).toEqual({ status: "available", version: "0.3.0" });
    updater.stop();
  });

  test("checks at start and then every ten minutes", async () => {
    vi.useFakeTimers();
    const { engine, updater } = setup("automatic");
    updater.start();
    await advanceTimersAsync();
    expect(engine.checks).toBe(1);
    vi.advanceTimersByTime(9 * 60 * 1000);
    await advanceTimersAsync();
    expect(engine.checks).toBe(1);
    vi.advanceTimersByTime(60 * 1000);
    await advanceTimersAsync();
    expect(engine.checks).toBe(2);
    updater.stop();
    vi.advanceTimersByTime(updateCheckIntervalMs);
    expect(engine.checks).toBe(2);
  });

  test("checks pause while asleep or locked and catch up once on return", async () => {
    vi.useFakeTimers();
    const power = new EventEmitter();
    const { engine, updater } = setup("automatic", undefined, power);
    updater.start();
    await advanceTimersAsync();
    power.emit("suspend");
    vi.advanceTimersByTime(3 * updateCheckIntervalMs);
    await advanceTimersAsync();
    expect(engine.checks).toBe(1);
    power.emit("lock-screen");
    power.emit("resume");
    expect(engine.checks).toBe(1);
    power.emit("unlock-screen");
    await advanceTimersAsync();
    expect(engine.checks).toBe(2);
    power.emit("lock-screen");
    power.emit("unlock-screen");
    await advanceTimersAsync();
    expect(engine.checks).toBe(2);
    vi.advanceTimersByTime(updateCheckIntervalMs);
    await advanceTimersAsync();
    expect(engine.checks).toBe(3);
    updater.stop();
    expect(power.listenerCount("resume")).toBe(0);
  });

  test("a found update stops periodic checks until it fails", async () => {
    vi.useFakeTimers();
    const { engine, updater } = setup("automatic");
    updater.start();
    await advanceTimersAsync();
    engine.emit("update-available", { version: "0.3.0" });
    vi.advanceTimersByTime(3 * updateCheckIntervalMs);
    await advanceTimersAsync();
    expect(engine.checks).toBe(1);
    engine.emit("error", new Error("Download interrupted."));
    expect(updater.status().state).toEqual({ status: "error" });
    vi.advanceTimersByTime(updateCheckIntervalMs);
    await advanceTimersAsync();
    expect(engine.checks).toBe(2);
    updater.stop();
  });

  test("an installation that cannot update never checks", async () => {
    const { engine, updater } = setup("unavailable");
    updater.start();
    const status = await updater.checkForUpdates();
    expect(engine.checks).toBe(0);
    expect(status.install).toBe("unavailable");
  });
});
