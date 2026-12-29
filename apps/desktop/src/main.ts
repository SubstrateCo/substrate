import * as agentWorkIPC from "@substrate/contracts/agent-work/ipc";
import * as attentionIPC from "@substrate/contracts/desktop/attention-ipc";
import * as compatibilityIPC from "@substrate/contracts/desktop/compatibility-ipc";
import { desktopIdentity } from "@substrate/contracts/desktop/identity";
import { handleBridge, type IpcValue } from "@substrate/contracts/desktop/ipc";
import { resolveDesktopLink } from "@substrate/contracts/desktop/links";
import { defaultMeetingReminderSettings } from "@substrate/contracts/desktop/screen-notifications-ipc";
import * as settingsIPC from "@substrate/contracts/desktop/settings-ipc";
import {
  navigationReadyChannel,
  navigationReadySchema,
} from "@substrate/contracts/desktop/window-ipc";
import * as cacheIPC from "@substrate/contracts/desktop/workspace-cache-ipc";
import * as harnessIPC from "@substrate/contracts/harness/ipc";
import { noticeURL } from "@substrate/contracts/notifications/notice";
import { realtimeChannel, realtimeMethods } from "@substrate/contracts/realtime";

import { installationId } from "./agents/installation.ts";
import { pickWorkspace } from "./agents/workspace-picker.ts";
import { composeDesktop } from "./app/composition.ts";
import { createDiagnosticLog } from "./app/diagnostic-log.ts";
import { drainShutdown, quitShutdownDeadlineMs, settleWithin } from "./app/lifecycle.ts";
import { startPerformanceLog } from "./app/performance-log.ts";
import { sampleRenderer, trackWindowEvents } from "./app/window-performance.ts";
import { createDesktopAuthClient } from "./auth/auth-client.ts";
import { clearingHttpCache } from "./auth/http-cache.ts";
import { sessionTokenCookie } from "./auth/session-token.ts";
import { createCacheRecovery } from "./cache/recovery.ts";
import { openThreadedWorkspaceCache } from "./cache/threaded-store.ts";
import { registerDictationBridge } from "./dictation/bridge.ts";
import { HarnessCommandError } from "./harness/controller/command-runtime.ts";
import { createPreviewCapture } from "./harness/mcp/interface-preview.ts";
import { createNativeAttentionBadge } from "./notifications/attention/native-badge.ts";
import { createAttentionSession } from "./notifications/attention/session.ts";
import { flashNotification } from "./notifications/flash.ts";
import { observeMeetingDiagnostics } from "./notifications/meetings/diagnostics.ts";
import { registerMeetingAlert } from "./notifications/meetings/meeting-alert.ts";
import {
  setupScreenNotifications,
  type ScreenNotifications,
} from "./notifications/screen-notifications.ts";
import { createUserSettingsStore } from "./settings/user-settings-store.ts";
import {
  applicationURL,
  bundledApplicationURL,
  navigateWorkspace,
  navigationTarget,
} from "./shell/navigation.ts";
import { configureScreenCapture } from "./shell/screen-capture/media.ts";
import { registerWindowBridge } from "./shell/title-bar/title-bar.ts";
import { trustedSender } from "./shell/trusted-sender.ts";
import { createShellWindow, configurePermissions } from "./shell/window.ts";
import { desktopAPITransport } from "./transport/api-transport.ts";
import { createDesktopCompatibility } from "./transport/compatibility.ts";
import { configureProtocols } from "./transport/protocols/protocols.ts";
import { publicConfigSchema, resolvePublicConfig } from "./transport/protocols/public-config.ts";
import { emitToRenderer } from "./transport/realtime/events.ts";
import { createWorkspaceCacheTransport } from "./transport/workspace-cache.ts";
import { setupDesktopUpdates } from "./updates/desktop-updates.ts";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  powerMonitor,
  session,
  shell,
  Tray,
} from "electron";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function main() {
  // Pause hidden painting without delaying ring expiry, badge reconciliation or realtime timers.
  app.commandLine.appendSwitch("disable-background-timer-throttling");
  if (process.platform === "win32") {
    // Electron 43 can report a minimized workspace as visible and its restored window as hidden.
    // Use explicit window visibility rather than Chromium's Windows occlusion estimates.
    const disabled = app.commandLine.getSwitchValue("disable-features");
    app.commandLine.appendSwitch(
      "disable-features",
      [disabled, "CalculateNativeWinOcclusion"].filter(Boolean).join(","),
    );
  }
  const identity = desktopIdentity(app.isPackaged);
  const desktopScheme = identity.scheme;
  const bundled = app.isPackaged || app.commandLine.hasSwitch("bundled-renderer");
  const rendererURL = bundled ? bundledApplicationURL : applicationURL;
  const target = (url: string) => navigationTarget(url, rendererURL);

  const errorPageURL = new URL(
    app.isPackaged ? "./offline.html" : "./shell/offline.html",
    import.meta.url,
  ).href;
  const errorPage = fileURLToPath(errorPageURL);
  const icon = fileURLToPath(
    new URL(
      `${app.isPackaged ? "./" : "../"}assets/${process.platform === "darwin" ? "icon-mac.png" : `icon.${process.platform === "win32" ? "ico" : "png"}`}`,
      import.meta.url,
    ),
  );
  app.setName(identity.name);
  if (process.platform === "win32") app.setAppUserModelId(identity.appId);
  const smokeTest = app.commandLine.hasSwitch("desktop-smoke-test");
  const testID = smokeTest ? process.env.SUBSTRATE_TEST_ID : undefined;
  if (testID && !/^[a-zA-Z0-9-]+$/.test(testID)) throw new Error("Invalid desktop test ID.");
  app.setPath(
    "userData",
    join(app.getPath("appData"), identity.directory, ...(testID ? ["tests", testID] : [])),
  );
  app.setPath("sessionData", app.getPath("userData"));
  const sessionPartition = smokeTest ? "substrate-smoke-test" : "persist:substrate";
  const publicConfig = resolvePublicConfig(process.env, {
    packaged: app.isPackaged,
    built: app.isPackaged
      ? publicConfigSchema
          .partial()
          .parse(
            JSON.parse(readFileSync(new URL("./desktop-config.json", import.meta.url), "utf8")),
          )
      : undefined,
  });
  const backend = publicConfig.apiURL;
  const allowedStorageOrigins = publicConfig.storageOrigins;
  let realtime: ReturnType<typeof composeDesktop>["realtime"] | undefined;
  let agentWork: ReturnType<typeof composeDesktop>["agentWork"] | undefined;
  let services: ReturnType<typeof composeDesktop> | undefined;
  let dictation: ReturnType<typeof registerDictationBridge> | undefined;
  let tray: Tray | undefined;
  let attentionSession: ReturnType<typeof createAttentionSession> | undefined;
  let quitting = false;
  const compatibility = createDesktopCompatibility({
    backend,
    fetch: (url, init) => fetch(url, init),
    changed: (state) => {
      for (const window of BrowserWindow.getAllWindows())
        emitToRenderer(window, compatibilityIPC.statusChannel, state, rendererURL);
      if (state.status === "compatible" && !smokeTest && !quitting) {
        attentionSession?.resume();
        agentWork?.start();
      }
    },
    suspend: async () => {
      if (meetingWindow && !meetingWindow.isDestroyed()) meetingWindow.destroy();
      attentionSession?.suspend();
      await Promise.all([dictation?.cancel(), services?.shutdown()]);
    },
  });
  const loginArguments = process.defaultApp
    ? [
        process.platform === "win32"
          ? `"${fileURLToPath(import.meta.url)}"`
          : fileURLToPath(import.meta.url),
        "--hidden",
      ]
    : ["--hidden"];
  const startHidden = process.argv.includes("--hidden");
  const timing = createDiagnosticLog(join(app.getPath("userData"), "timing.log"));
  const meetingLogPath = join(app.getPath("userData"), "meetings.log");
  const meetingLog = createDiagnosticLog(meetingLogPath);
  meetingLog("launch", { version: app.getVersion() });
  const startedAt = Math.round(process.getCreationTime() ?? Date.now());
  const sinceStart = () => Date.now() - startedAt;
  timing("launch", {
    version: app.getVersion(),
    startedAt: new Date(startedAt).toISOString(),
    // The update installer starts the new version with --updated.
    updated: process.argv.includes("--updated"),
    hidden: startHidden,
  });
  const appSession = () => session.fromPartition(sessionPartition);
  let workspaceCache: ReturnType<typeof createWorkspaceCacheTransport> | undefined;
  async function stopSession() {
    if (meetingWindow && !meetingWindow.isDestroyed()) meetingWindow.destroy();
    attentionSession?.clear();
    try {
      await dictation?.cancel();
    } finally {
      await services?.shutdown();
    }
  }
  const { authClient, handleAuthLink, initializeSession } = createDesktopAuthClient(
    backend,
    publicConfig.webURL ?? applicationURL,
    smokeTest,
    () => mainWindow,
    clearingHttpCache(appSession, () => {
      attentionSession?.suspend();
      void workspaceCache?.reset().catch(console.error);
      void stopSession().catch(console.error);
    }),
    // Another account signed in: the renderer reloads without the last account's previews.
    clearingHttpCache(appSession, async () => {
      await Promise.all([stopSession(), workspaceCache?.reset().catch(console.error)]);
      attentionSession?.resume();
      if (!smokeTest && compatibility.available()) agentWork?.start();
      const contents = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : undefined;
      if (contents && !contents.isDestroyed() && target(contents.getURL()) === "internal")
        contents.reload();
    }),
    desktopScheme,
  );
  let mainWindow: BrowserWindow | undefined;
  let meetingWindow: BrowserWindow | undefined;
  const windowEvents = trackWindowEvents();
  let pendingDestination: string | undefined;
  let navigationReady = false;

  function acceptLinks(values: string[]) {
    for (const value of values) {
      const destination = resolveDesktopLink(value, rendererURL, desktopScheme);
      if (destination) pendingDestination = destination;
      else
        void handleAuthLink(value).catch(() => {
          mainWindow?.webContents.send("better-auth:error", {
            message: "Could not complete sign-in. Please try again.",
            path: "/auth/callback",
          });
        });
    }
    navigatePending();
  }

  function navigatePending() {
    if (!mainWindow || !pendingDestination) return;
    const destination = pendingDestination;
    pendingDestination = undefined;
    navigateWorkspace(mainWindow, destination, rendererURL, navigationReady);
  }

  function openDestination(destination: string) {
    pendingDestination = destination;
    showWindow();
    navigatePending();
  }

  acceptLinks(process.argv);
  app.on("open-url", (event, url) => {
    event.preventDefault();
    acceptLinks([url]);
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show();
    mainWindow?.focus();
  });

  let windowTimed = false;
  function createWindow() {
    const window = createShellWindow({
      name: identity.name,
      icon,
      production: app.isPackaged,
      rendererURL,
      partition: sessionPartition,
      preload: fileURLToPath(
        new URL(app.isPackaged ? "./preload.cjs" : "../.runtime/preload.cjs", import.meta.url),
      ),
      meetingPreload: fileURLToPath(
        new URL(
          app.isPackaged ? "./meeting-preload.cjs" : "../.runtime/meeting-preload.cjs",
          import.meta.url,
        ),
      ),
      onMeetingWindow: (child) => {
        meetingWindow = child;
        if (child) {
          windowEvents.watch(child, true);
          observeMeetingDiagnostics(child, "meeting", meetingLog);
        }
      },
      startHidden: startHidden && !smokeTest,
      errorPageURL,
      errorPage,
      shouldHide: () => !quitting && !smokeTest,
      onClosed: () => {
        navigationReady = false;
        void stopSession().catch(console.error);
        mainWindow = undefined;
      },
      onNavigation: () => {
        navigationReady = false;
        realtime?.disconnect();
        void dictation?.cancel();
      },
    });
    mainWindow = window;
    observeMeetingDiagnostics(window, "workspace", meetingLog);
    windowEvents.watch(window, false);
    workspaceCache?.setHidden(startHidden && !smokeTest);
    window.on("hide", () => workspaceCache?.setHidden(true));
    window.on("show", () => workspaceCache?.setHidden(false));
    window.on("unresponsive", () => timing("window-unresponsive", { msSinceStart: sinceStart() }));
    window.on("responsive", () => timing("window-responsive", { msSinceStart: sinceStart() }));
    window.webContents.ipc.on(navigationReadyChannel, (event, value) => {
      if (!trustedSender(event, mainWindow?.webContents, rendererURL)) return;
      const ready = navigationReadySchema.safeParse(value);
      if (ready.success) navigationReady = ready.data;
    });
    window.webContents.on("render-process-gone", () => {
      navigationReady = false;
      void dictation?.cancel();
    });
    if (!windowTimed) {
      windowTimed = true;
      if (!startHidden || smokeTest)
        window.once("ready-to-show", () => timing("window-ready", { msSinceStart: sinceStart() }));
      window.webContents.once("did-finish-load", () =>
        timing("page-loaded", { msSinceStart: sinceStart() }),
      );
    }
    if (pendingDestination) navigatePending();
    else void window.loadURL(rendererURL).catch(console.error);
  }

  function showWindow() {
    if (!mainWindow) createWindow();
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show();
    mainWindow?.focus();
  }

  function createTray(recover: () => Promise<void>) {
    const trayIcon =
      process.platform === "darwin"
        ? nativeImage.createFromPath(join(dirname(icon), "trayTemplate.png"))
        : icon;
    tray = new Tray(trayIcon);
    tray.setToolTip(identity.name);
    const path = join(app.getPath("userData"), "performance.jsonl");
    const diagnostics = startPerformanceLog({
      path,
      version: app.getVersion(),
      startedAt,
      metrics: () => app.getAppMetrics(),
      meetingWindowOpen: () => !!meetingWindow && !meetingWindow.isDestroyed(),
      meetingVisible: () =>
        !!meetingWindow &&
        !meetingWindow.isDestroyed() &&
        meetingWindow.isVisible() &&
        !meetingWindow.isMinimized(),
      windowEvents: windowEvents.snapshot,
      workerRetention: () => services?.workerRetention(),
      realtimeChanges: () => services?.realtimeChanges(),
      renderers: async (at) =>
        Promise.all(
          BrowserWindow.getAllWindows().map((window) => sampleRenderer(window.webContents, at)),
        ),
      workspaceCache: () => workspaceCache?.metrics(),
      workspace: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return "closed";
        if (mainWindow.isMinimized()) return "minimized";
        if (!mainWindow.isVisible()) return "tray";
        return mainWindow.isFocused() ? "focused" : "background";
      },
    });
    app.once("will-quit", diagnostics.stop);
    powerMonitor.on("suspend", () => timing("system-suspend"));
    powerMonitor.on("resume", () => timing("system-resume"));
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: `Open ${identity.name}`, click: showWindow },
        {
          label: "Show meeting log",
          click: () => shell.showItemInFolder(meetingLogPath),
        },
        {
          label: "Clear Device Cache and Reload…",
          click: () => {
            showWindow();
            void recover().catch(console.error);
          },
        },
        {
          label: "Show performance log",
          click: () => {
            void diagnostics.capture().then(
              () => shell.showItemInFolder(path),
              () => shell.showItemInFolder(join(app.getPath("userData"), "timing.log")),
            );
          },
        },
        { type: "separator" },
        { label: "Quit", click: () => app.quit() },
      ]),
    );
    tray.on("click", showWindow);
  }

  if (!app.requestSingleInstanceLock()) {
    console.log(`${identity.name} is already running. Focusing the existing window.`);
    app.quit();
  } else {
    authClient.setupMain({ getWindow: () => mainWindow, scheme: false, bridges: true, csp: false });
    if (!smokeTest) {
      if (process.defaultApp)
        app.setAsDefaultProtocolClient(desktopScheme, process.execPath, [
          fileURLToPath(import.meta.url),
        ]);
      else app.setAsDefaultProtocolClient(desktopScheme);
    }
    let updating = false;
    let relaunching = false;
    app.on("second-instance", (_event, argv) => {
      // This app is closing and still holds the single-instance lock. Start again once it exits,
      // with the new launch's arguments, instead of showing a window that is about to close.
      if (quitting) {
        if (!updating && !relaunching) {
          relaunching = true;
          timing("relaunch-requested");
          app.relaunch({ args: argv.slice(1) });
        }
        return;
      }
      acceptLinks(argv);
      showWindow();
    });
    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") app.quit();
    });
    let shutdownComplete = false;
    let finishing: Promise<void> | undefined;
    function finishShutdown() {
      return (finishing ??= drainAndQuit());
    }
    async function drainAndQuit() {
      mainWindow?.hide();
      attentionSession?.suspend();
      tray?.destroy();
      tray = undefined;
      const began = Date.now();
      timing("shutdown-started", { reason: updating ? "update" : "quit" });
      const shutdown = drainShutdown(
        [() => dictation?.cancel(), () => services?.shutdown(), () => workspaceCache?.close()],
        console.error,
      );
      const result = await settleWithin(shutdown, quitShutdownDeadlineMs);
      if (result === "timed-out") console.warn("Shutdown did not finish in time. Quitting.");
      timing("shutdown-finished", { ms: Date.now() - began, timedOut: result === "timed-out" });
      shutdownComplete = true;
    }
    // The update installer replaces the app as soon as it quits. Finish the same shutdown first,
    // so before-quit does not hold the old version open while the installer runs.
    async function shutdownForUpdate() {
      quitting = true;
      updating = true;
      await finishShutdown();
    }
    app.on("before-quit", (event) => {
      quitting = true;
      if (shutdownComplete || !services) return;
      event.preventDefault();
      if (!finishing) void finishShutdown().finally(() => app.quit());
    });
    void app
      .whenReady()
      .then(async () => {
        initializeSession();
        const attentionBadge = createNativeAttentionBadge(
          () => mainWindow,
          join(dirname(icon), "attention-badges.png"),
        );
        attentionSession = createAttentionSession({
          apply: attentionBadge.set,
          token: () => sessionTokenCookie(authClient.getCookie()),
          readIdentity: async (signal) => {
            const session = await authClient.getSession({ fetchOptions: { signal } });
            const user = session.data?.user;
            return user ? { userId: user.id, verified: user.emailVerified } : null;
          },
        });
        function handleTrustedIpc<T>(
          channel: string,
          unavailable: () => Error,
          dispatch: (method: string, value?: IpcValue) => T,
        ) {
          ipcMain.handle(channel, (event, method, value) => {
            if (!trustedSender(event, mainWindow?.webContents, rendererURL)) throw unavailable();
            return dispatch(method, value);
          });
        }
        const badgeSession = attentionSession;
        const dispatchAttention = handleBridge(attentionIPC.channel, attentionIPC.methods, {
          set: (input) => badgeSession.set(input),
        });
        handleTrustedIpc(
          attentionIPC.channel,
          () => new Error("Attention unavailable."),
          dispatchAttention,
        );
        registerWindowBridge(rendererURL, backend, () => mainWindow);
        const desktopSession = session.fromPartition(sessionPartition);
        // A meeting window in an older release could register the browser's caching worker.
        // Remove it before any renderer loads, without clearing cookies or other app storage.
        await desktopSession.clearStorageData({
          origin: rendererURL,
          storages: ["serviceworkers"],
        });
        const installation = installationId(app.getPath("userData"));
        const accountsDirectory = join(app.getPath("userData"), "accounts");
        const records = createWorkspaceCacheTransport({
          enabled: process.env.SUBSTRATE_WORKSPACE_CACHE !== "0",
          directory: join(app.getPath("userData"), "workspace-cache"),
          backend,
          openStore: openThreadedWorkspaceCache,
          cookie: () => sessionTokenCookie(authClient.getCookie()),
        });
        workspaceCache = records;
        const recover = createCacheRecovery({
          window: () => mainWindow,
          offlineURL: errorPageURL,
          reopen: (window) => window.loadURL(rendererURL),
          ask: (window, options) => dialog.showMessageBox(window, options),
          clearRecords: () => records.reset(),
          clearMedia: () => desktopSession.clearCache(),
          prepare: () => updates.prepareWindows(),
        });
        const dispatchCache = handleBridge(cacheIPC.channel, cacheIPC.methods, {
          stats: ({ organizationId }) => records.stats(organizationId),
          clear: ({ organizationId, domain }) => records.clear(organizationId, domain),
          clearMedia: () => desktopSession.clearCache(),
          recover,
        });
        handleTrustedIpc(
          cacheIPC.channel,
          () => new Error("Workspace cache unavailable."),
          dispatchCache,
        );
        const fetchAPI = desktopAPITransport({
          workspaceCache: records,
          onIncompatible: compatibility.block,
          blocked: compatibility.blocked,
          available: compatibility.available,
          getCookie: () => authClient.getCookie(),
          authFetch: (path, options) => authClient.$fetch(path, options),
          installationId: installation,
          previewCache: {
            fetch: (url, init) =>
              desktopSession.fetch(url, { ...init, bypassCustomProtocolHandlers: true }),
            cookie: () => sessionTokenCookie(authClient.getCookie()),
          },
        });
        const screenNotifications: ScreenNotifications | undefined = smokeTest
          ? undefined
          : setupScreenNotifications({
              onOverlayCreated: windowEvents.overlayCreated,
              rendererURL,
              partition: sessionPartition,
              preload: fileURLToPath(
                new URL(
                  app.isPackaged ? "./overlay-preload.cjs" : "../.runtime/overlay-preload.cjs",
                  import.meta.url,
                ),
              ),
              production: app.isPackaged,
              userData: app.getPath("userData"),
              onWake: () => void services?.meetingReminders?.refresh(),
            });
        const rendererDirectory = bundled
          ? fileURLToPath(
              new URL(app.isPackaged ? "./renderer/" : "../../web/dist/", import.meta.url),
            )
          : undefined;
        services = composeDesktop({
          capturePreview: createPreviewCapture(rendererURL, rendererDirectory),
          blocked: () => !compatibility.available(),
          onRealtimeIncompatible: compatibility.block,
          onRealtimeHandshakeIncompatible: () => {
            compatibility.invalidate();
            void compatibility.check().catch(console.error);
          },
          backend,
          accountsDirectory,
          cacheDirectory: join(app.getPath("userData"), "cache", "agent-usage"),
          fetchAPI,
          getCookie: () => authClient.getCookie(),
          workerEntry: fileURLToPath(
            new URL(
              app.isPackaged ? "./harness-worker.js" : "../.runtime/harness-worker.js",
              import.meta.url,
            ),
          ),
          installationId: installation,
          device: { name: hostname(), platform: process.platform },
          migrationsDirectory: app.isPackaged
            ? fileURLToPath(new URL("./client-storage-migrations/", import.meta.url))
            : undefined,
          emit: (channel, value) => emitToRenderer(mainWindow, channel, value, rendererURL),
          showNotification: ({ title, body, silent, flash }, onClick) => {
            if (!Notification.isSupported() || mainWindow?.isFocused()) return undefined;
            const notification = new Notification({ title, body, silent });
            notification.on("click", () => {
              void onClick().catch(() => {});
            });
            notification.show();
            flashNotification(mainWindow, flash, powerMonitor);
            return () => notification.close();
          },
          openNotification: (target) => openDestination(noticeURL(target, rendererURL)),
          screenNotifications,
          openExternal: (url) => void shell.openExternal(url).catch(console.error),
          openCalendarEvent: ({ organizationId, eventId, date }) => {
            const destination = new URL("/calendar", rendererURL);
            destination.searchParams.set("workspaceId", organizationId);
            destination.searchParams.set("eventId", eventId);
            destination.searchParams.set("date", date);
            openDestination(destination.href);
          },
          pickWorkspace,
        });
        const composed = services;
        const dispatchCompatibility = handleBridge(
          compatibilityIPC.channel,
          compatibilityIPC.methods,
          {
            get: () => compatibility.get(),
            check: () => compatibility.check(),
            reportIncompatible: (policy) => {
              compatibility.block(policy);
              return compatibility.get();
            },
          },
        );
        handleTrustedIpc(
          compatibilityIPC.channel,
          () => new Error("Compatibility unavailable."),
          dispatchCompatibility,
        );
        const clearMeetingAlert = registerMeetingAlert({
          rendererURL,
          backend,
          getWindow: () => mainWindow,
          fetchAPI,
          organization: async () => (await composed.authority.verify()).organizationId,
        });
        composed.authority.onChange(clearMeetingAlert);
        ({ agentWork, realtime } = composed);
        const dispatchRealtime = handleBridge(realtimeChannel, realtimeMethods, {
          connect: (input) => composed.realtime.connect(input),
          disconnect: () => composed.realtime.disconnect(),
          // Electron main owns native activity. Renderer focus must not override it.
          setPresenceActivity: () => {},
          watchPresence: (input) => composed.realtime.watchPresence(input),
          setViewing: (input) => composed.realtime.setViewing(input),
        });
        handleTrustedIpc(
          realtimeChannel,
          () => new Error("Realtime unavailable."),
          dispatchRealtime,
        );
        void compatibility.check();
        handleTrustedIpc(
          agentWorkIPC.channel,
          () => new Error("Agent work unavailable."),
          (method, value) => {
            if (!compatibility.available()) throw new Error("Update the app to continue.");
            return composed.agentWork.call(method, value);
          },
        );
        const userSettings = createUserSettingsStore(
          join(app.getPath("userData"), "user-settings.json"),
        );
        dictation = registerDictationBridge({
          getWindow: () => mainWindow,
          rendererURL,
          preference: userSettings.dictationEnabled,
          savePreference: userSettings.setDictationEnabled,
        });
        powerMonitor.on("suspend", () => void dictation?.cancel());
        const readSettings = () => ({
          launchAtLogin: app.getLoginItemSettings({ args: loginArguments }).openAtLogin,
          meetingReminders: screenNotifications?.store.settings() ?? defaultMeetingReminderSettings,
        });
        const dispatchSettings = handleBridge(settingsIPC.channel, settingsIPC.methods, {
          get: readSettings,
          setLaunchAtLogin: (enabled) => {
            app.setLoginItemSettings({ openAtLogin: enabled, args: loginArguments });
            return readSettings();
          },
          setMeetingReminders: (value) => {
            if (!screenNotifications) throw new Error("Meeting reminders unavailable.");
            screenNotifications.store.setSettings(value);
            void composed.meetingReminders?.refresh();
            return readSettings();
          },
          getShortcuts: () => userSettings.shortcuts(),
          setShortcuts: (value) => userSettings.setShortcuts(value),
        });
        handleTrustedIpc(
          settingsIPC.channel,
          () => new Error("Settings unavailable."),
          dispatchSettings,
        );
        const dispatchHarness = handleBridge(harnessIPC.channel, harnessIPC.methods, {
          status: (input) => composed.harness.run("status", input),
          synchronize: () => composed.harness.run("synchronize"),
          disconnect: () => composed.shutdown(),
          listModels: (input) => composed.harness.run("listModels", input),
          readQuota: (input) => composed.harness.run("readQuota", input),
          scanConfiguration: (input) => composed.harness.run("scanConfiguration", input),
          scanSkillPackages: (input) => composed.harness.run("scanSkillPackages", input),
          previewSkillSource: (input) => composed.harness.run("previewSkillSource", input),
          installSkillPackage: (input) => composed.harness.run("installSkillPackage", input),
          removeSkillPackage: (input) => composed.harness.run("removeSkillPackage", input),
          updateSkillPackages: (input) => composed.harness.run("updateSkillPackages", input),
          setSkillUpdateFrequency: (input) =>
            composed.harness.run("setSkillUpdateFrequency", input),
          saveSkill: (input) => composed.harness.run("saveSkill", input),
          deleteSkill: (input) => composed.harness.run("deleteSkill", input),
          resetDefaults: (input) => composed.harness.run("resetDefaults", input),
          "mcp.list": () => composed.mcp.list(),
          "mcp.save": (input) => composed.mcp.save(input),
          "mcp.delete": (input) => composed.mcp.delete(input),
          "mcp.setAgent": (input) => composed.mcp.setAgent(input),
          "mcp.test": (input) => composed.mcp.test(input),
          "mcp.signIn": (input) => composed.mcp.signIn(input),
          "mcp.cancelSignIn": (input) => composed.mcp.cancelSignIn(input),
          "mcp.signOut": (input) => composed.mcp.signOut(input),
          "mcp.catalogLogos": () => composed.mcp.catalogLogos(),
          "mcp.favicon": (input) => composed.mcp.favicon(input),
          chooseWorkspace: (input) => composed.harness.run("chooseWorkspace", input),
          clearWorkspace: (input) => composed.harness.run("clearWorkspace", input),
          signIn: (input) => composed.harness.run("signIn", input),
          readSignIn: (input) => composed.harness.run("readSignIn", input),
          sendSignInInput: (input) => composed.harness.run("sendSignInInput", input),
          cancelSignIn: (input) => composed.harness.run("cancelSignIn", input),
          signOut: (input) => composed.harness.run("signOut", input),
          installHarness: (input) => composed.harness.run("installHarness", input),
          readInstall: (input) => composed.harness.run("readInstall", input),
          cancelInstall: (input) => composed.harness.run("cancelInstall", input),
        });
        handleTrustedIpc(
          harnessIPC.channel,
          () => new HarnessCommandError("harness-unavailable", "Harness unavailable."),
          (method, value) => {
            if (!compatibility.available())
              throw new HarnessCommandError("harness-unavailable", "Update the app to continue.");
            return dispatchHarness(method, value);
          },
        );
        configureProtocols({
          desktopSession,
          bundled,
          rendererURL,
          backend,
          allowedStorageOrigins,
          fetchAPI,
          directory: rendererDirectory ?? ".",
        });
        const appWindows = () => [mainWindow, meetingWindow];
        const allowDisplayCapture = configureScreenCapture(desktopSession, appWindows, rendererURL);
        configurePermissions(desktopSession, appWindows, rendererURL, allowDisplayCapture);
        async function reloadWorkspace(force: boolean) {
          const contents = mainWindow?.webContents;
          if (!contents || contents.isDestroyed()) return;
          if (!contents.isCrashed()) {
            try {
              await updates.prepareWindows();
            } catch {
              // The renderer declined the reload or could not confirm draft safety.
              return;
            }
          }
          if (contents !== mainWindow?.webContents || contents.isDestroyed()) return;
          if (force) contents.reloadIgnoringCache();
          else contents.reload();
        }
        Menu.setApplicationMenu(
          Menu.buildFromTemplate([
            ...(process.platform === "darwin" ? [{ role: "appMenu" as const }] : []),
            { role: "fileMenu" },
            { role: "editMenu" },
            {
              label: "View",
              submenu: [
                {
                  label: "Reload Workspace",
                  accelerator: "CmdOrCtrl+R",
                  click: () => void reloadWorkspace(false),
                },
                {
                  label: "Force Reload Workspace",
                  accelerator: "CmdOrCtrl+Shift+R",
                  click: () => void reloadWorkspace(true),
                },
                {
                  label: "Clear Device Cache and Reload…",
                  accelerator: "CmdOrCtrl+Alt+Shift+R",
                  click: () => void recover().catch(console.error),
                },
                { role: "toggleDevTools" },
                { type: "separator" },
                { role: "resetZoom" },
                { role: "zoomIn" },
                { role: "zoomOut" },
                { type: "separator" },
                { role: "togglefullscreen" },
              ],
            },
            { role: "windowMenu" },
          ]),
        );
        if (process.platform === "darwin") app.dock?.setIcon(icon);
        createWindow();
        const updates = setupDesktopUpdates({
          enabled: !smokeTest,
          getWindow: () => mainWindow,
          getWorkspaceWindows: () => (mainWindow ? [mainWindow] : []),
          showWindow,
          rendererURL,
          prepareInstall: shutdownForUpdate,
          timing,
        });
        updates.start();
        app.on("activate", () => {
          if (!mainWindow) createWindow();
          else mainWindow.show();
        });
        if (!smokeTest) createTray(recover);
      })
      .catch((error) => {
        console.error(error);
        app.exit(1);
      });
  }
}

main();
