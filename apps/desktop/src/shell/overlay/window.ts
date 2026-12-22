import {
  eventChannel,
  type ScreenNotificationEvent,
} from "@substrate/contracts/desktop/screen-notifications-ipc";

import type { DiagnosticLog } from "../../app/diagnostic-log.ts";
import { schedule, systemClock, type CancelTimer } from "../../notifications/timers.ts";
import { emitToRenderer } from "../../transport/realtime/events.ts";
import { overlayBounds } from "./bounds.ts";
import { Effect, Exit, Scope } from "effect";
import {
  BrowserWindow,
  powerMonitor,
  screen,
  type BrowserWindowConstructorOptions,
} from "electron";

const overlayHideDelayMs = 250;
const displayChangeDebounceMs = 500;
const rendererReadyTimeoutMs = 10_000;

export function createOverlayWindow(options: {
  rendererURL: string;
  partition: string;
  preload: string;
  production: boolean;
  diagnostic: DiagnosticLog;
  onOverlayCreated?(): void;
}) {
  let window: BrowserWindow | undefined;
  let wanted = false;
  let rendererReady = false;
  let scope = Scope.makeUnsafe();
  let readyTimer: CancelTimer | undefined;
  let hideTimer: CancelTimer | undefined;
  let recreateTimer: CancelTimer | undefined;
  const live = () => (window && !window.isDestroyed() ? window : undefined);

  let interactive = false;
  function setInteractive(value: boolean) {
    const target = live();
    if (!target || value === interactive || (value && !rendererReady)) return;
    if (value) target.setIgnoreMouseEvents(false);
    else target.setIgnoreMouseEvents(true, { forward: true });
    interactive = value;
  }

  function place(target: BrowserWindow) {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    target.setBounds(overlayBounds(display.workArea));
  }

  function showReady() {
    const target = live();
    if (!target || !wanted || !rendererReady) return;
    if (target.isVisible()) return;
    place(target);
    target.showInactive();
  }

  function create() {
    const darwin = process.platform === "darwin";
    const settings: BrowserWindowConstructorOptions = {
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      thickFrame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        partition: options.partition,
        preload: options.preload,
        backgroundThrottling: false,
        additionalArguments: [
          `--substrate-origin=${options.rendererURL}`,
          ...(options.production ? ["--substrate-production"] : []),
        ],
      },
    };
    if (darwin) {
      settings.type = "panel";
      settings.hiddenInMissionControl = true;
    }
    const created = new BrowserWindow(settings);
    options.onOverlayCreated?.();
    created.setAlwaysOnTop(true, "screen-saver");
    created.setContentProtection(true);
    if (darwin)
      created.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    created.setIgnoreMouseEvents(true, { forward: true });
    interactive = false;
    const contents = created.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("will-attach-webview", (event) => event.preventDefault());
    window = created;
    rendererReady = false;
    let loaded = false;
    function fail(reason: string, detail?: string) {
      if (live() !== created) return;
      const fields = {
        reason,
        url: contents.getURL(),
        loaded,
        rendererReady,
        detail: detail ?? null,
      };
      options.diagnostic("overlay-failed", fields);
      console.error("Screen notification overlay failed", fields);
      created.destroy();
    }
    function waitForReady() {
      if (live() !== created) return;
      rendererReady = false;
      loaded = false;
      if (created.isVisible()) created.hide();
      readyTimer?.();
      readyTimer = schedule(scope, systemClock, rendererReadyTimeoutMs, () =>
        fail("Renderer readiness timed out"),
      );
    }
    created.on("closed", () => {
      if (window !== created) return;
      readyTimer?.();
      readyTimer = undefined;
      rendererReady = false;
      window = undefined;
    });
    contents.on("did-start-navigation", (_event, _url, inPlace, isMainFrame) => {
      if (isMainFrame && !inPlace) waitForReady();
    });
    contents.on("did-finish-load", () => {
      loaded = true;
    });
    contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      if (isMainFrame) fail("Main-frame load failed", `${description} (${code}): ${url}`);
    });
    contents.on("render-process-gone", (_event, details) =>
      fail("Renderer exited", `${details.reason} (${details.exitCode})`),
    );
    waitForReady();
    options.diagnostic("overlay-loading", { url: `${options.rendererURL}/overlay.html` });
    void created
      .loadURL(`${options.rendererURL}/overlay.html`)
      .catch((error) => fail("Load rejected", String(error)));
    return created;
  }

  function show() {
    hideTimer?.();
    hideTimer = undefined;
    wanted = true;
    if (!live()) create();
    showReady();
  }

  // Close the overlay when it has no cards: a hidden window keeps a renderer process (about
  // 100 MB) running. show() creates a new one, which calls ready() and replays the cards.
  function hide() {
    wanted = false;
    hideTimer?.();
    hideTimer = schedule(scope, systemClock, overlayHideDelayMs, () => {
      hideTimer = undefined;
      if (wanted) return;
      live()?.destroy();
      window = undefined;
    });
  }

  // Transparent windows can turn black after display or lock changes. Replace the window; the new
  // overlay calls ready() and replays the cards.
  function recreate() {
    if (!window) return;
    recreateTimer?.();
    recreateTimer = schedule(scope, systemClock, displayChangeDebounceMs, () => {
      recreateTimer = undefined;
      if (!window) return;
      live()?.destroy();
      create();
    });
  }

  screen.on("display-metrics-changed", recreate);
  screen.on("display-added", recreate);
  screen.on("display-removed", recreate);
  powerMonitor.on("unlock-screen", recreate);

  return {
    destroy() {
      Effect.runFork(Scope.close(scope, Exit.void));
      scope = Scope.makeUnsafe();
      readyTimer = hideTimer = recreateTimer = undefined;
      wanted = false;
      live()?.destroy();
      window = undefined;
    },
    webContents: () => live()?.webContents,
    ready() {
      const target = live();
      if (!target) return;
      readyTimer?.();
      readyTimer = undefined;
      rendererReady = true;
      options.diagnostic("overlay-ready", { url: target.webContents.getURL() });
      showReady();
    },
    emit(event: ScreenNotificationEvent) {
      if (event.type === "remove") setInteractive(false);
      emitToRenderer(live(), eventChannel, event, options.rendererURL);
    },
    show,
    hide,
    setInteractive,
  };
}
