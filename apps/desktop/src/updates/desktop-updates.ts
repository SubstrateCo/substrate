import { handleBridge, type IpcValue } from "@substrate/contracts/desktop/ipc";
import * as updatesIPC from "@substrate/contracts/desktop/updates-ipc";

import type { DiagnosticLog } from "../app/diagnostic-log.ts";
import { trustedSender } from "../shell/trusted-sender.ts";
import { emitToRenderer } from "../transport/realtime/events.ts";
import { createInstallPreparation } from "./install-preparation.ts";
import { removeInstalledDownload } from "./installer-cache.ts";
import { loadReleaseNotes } from "./release-notes.ts";
import { releasePageURL, releaseRepositorySchema } from "./release-repository.ts";
import { createDesktopUpdater, updateInstallMode } from "./updater.ts";
import {
  app,
  type BrowserWindow,
  type WebContents,
  ipcMain,
  Notification,
  net,
  powerMonitor,
  shell,
} from "electron";
import electronUpdater from "electron-updater";
import { readFileSync } from "node:fs";
import { join } from "node:path";

function readReleaseRepository() {
  try {
    return releaseRepositorySchema.parse(
      JSON.parse(readFileSync(new URL("./update-config.json", import.meta.url), "utf8")),
    );
  } catch (error) {
    console.error("Desktop updates are off: the build has no valid update-config.json.", error);
    return undefined;
  }
}

/**
 * Checks the public releases repository and exposes update status to the renderer. Updates run
 * only in packaged builds; electron-updater reads the feed from the app-update.yml that
 * electron-builder writes from the same publish config.
 */
export function setupDesktopUpdates(options: {
  enabled: boolean;
  getWindow: () => BrowserWindow | undefined;
  getWorkspaceWindows: () => BrowserWindow[];
  showWindow: () => void;
  rendererURL: string;
  prepareInstall: () => Promise<void>;
  timing: DiagnosticLog;
}) {
  const repository = options.enabled && app.isPackaged ? readReleaseRepository() : undefined;
  let loggedStatus: updatesIPC.DesktopUpdateState["status"] | undefined;
  const install = repository ? updateInstallMode(process.platform, app.isPackaged) : "unavailable";
  const preparations = new Map<WebContents, ReturnType<typeof createInstallPreparation>>();
  async function prepareWindows() {
    if (preparations.size) throw new Error("Draft confirmation already pending.");
    // Meeting and screen-notification windows use other preloads and hold no workspace drafts.
    const windows = options.getWorkspaceWindows().filter((window) => !window.isDestroyed());
    if (!windows.length) throw new Error("Open the workspace before updating.");
    options.showWindow();
    try {
      await Promise.all(
        windows.map(async (window) => {
          const contents = window.webContents;
          const preparation = createInstallPreparation({
            send: (request) =>
              emitToRenderer(window, updatesIPC.prepareChannel, request, options.rendererURL),
          });
          preparations.set(contents, preparation);
          contents.once("render-process-gone", preparation.cancel);
          contents.once("destroyed", preparation.cancel);
          contents.once("did-start-navigation", preparation.cancel);
          try {
            await preparation.prepare();
          } finally {
            preparations.delete(contents);
            contents.removeListener("render-process-gone", preparation.cancel);
            contents.removeListener("destroyed", preparation.cancel);
            contents.removeListener("did-start-navigation", preparation.cancel);
          }
        }),
      );
    } finally {
      for (const preparation of preparations.values()) preparation.cancel();
    }
  }
  const local = process.env.LOCALAPPDATA;
  const cacheReady =
    install === "automatic" &&
    process.platform === "win32" &&
    process.argv.includes("--updated") &&
    local
      ? removeInstalledDownload(join(local, "@substratedesktop-updater")).catch(() => {
          // A missing or locked installer must not prevent the next update.
        })
      : undefined;
  const updater = createDesktopUpdater({
    cacheReady,
    // The getter constructs the platform updater, so only touch it when updates can run.
    engine: install === "unavailable" ? undefined : electronUpdater.autoUpdater,
    install,
    appVersion: app.getVersion(),
    releasePage: (version) => (repository ? releasePageURL(repository, version) : ""),
    onChange: (status) => {
      // Progress repeats "downloading"; log each status once as it begins.
      if (status.state.status !== loggedStatus) {
        loggedStatus = status.state.status;
        options.timing("update-status", {
          status: status.state.status,
          version: "version" in status.state ? status.state.version : null,
        });
      }
      emitToRenderer(options.getWindow(), updatesIPC.statusChannel, status, options.rendererURL);
    },
    onAttention: (state) => {
      if (!Notification.isSupported() || options.getWindow()?.isFocused()) return;
      const notification = new Notification(
        state.status === "ready"
          ? {
              title: "Update ready",
              body: `Restart Substrate to install version ${state.version}.`,
            }
          : {
              title: `Substrate ${state.version} is available`,
              body: "Open Substrate to download it.",
            },
      );
      notification.on("click", options.showWindow);
      notification.show();
    },
    openExternal: (url) => shell.openExternal(url),
    prepareWindows,
    prepareInstall: async () => {
      await options.prepareInstall();
      // The updater starts the installer and quits right after this returns.
      options.timing("installer-starting");
    },
    onInstallFailure: () => {
      // Shutdown closed the workspace cache and services. Start clean, without --hidden or links.
      try {
        app.relaunch({ args: [] });
      } finally {
        app.exit(1);
      }
    },
    log: (message, error) => console.error(message, error),
    power: powerMonitor,
  });
  const dispatch = handleBridge(updatesIPC.channel, updatesIPC.methods, {
    get: () => updater.status(),
    getReleaseNotes: ({ previous }) =>
      repository
        ? loadReleaseNotes({
            repository,
            current: app.getVersion(),
            previous,
            fetch: (url, init) => net.fetch(url, init),
          })
        : [],
    checkForUpdates: () => updater.checkForUpdates(),
    installNow: () => updater.installNow(),
    openDownloadPage: () => updater.openDownloadPage(),
  });
  ipcMain.handle(updatesIPC.channel, (event, method, value) => {
    if (!trustedSender(event, options.getWindow()?.webContents, options.rendererURL))
      throw new Error("Updates unavailable.");
    return dispatch(method, value);
  });
  ipcMain.on(updatesIPC.prepareReplyChannel, (event, value: IpcValue) => {
    const preparation = preparations.get(event.sender);
    if (!preparation || !trustedSender(event, event.sender, options.rendererURL)) return;
    const reply = updatesIPC.preparationReplySchema.safeParse(value);
    if (reply.success) preparation.prepared(reply.data);
  });
  return { start: () => updater.start(), prepareWindows };
}
