import type { ScreenNotification } from "@substrate/contracts/desktop/screen-notifications-ipc";

import { jest, mock } from "bun:test";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";

jest.useFakeTimers();
const rendererURL = "https://desktop.substrate.local";
const lifecycle = new EventEmitter();
const windows: Window[] = [];
let rejectLoad: (reason: Error) => void = () => {};
let dispatch: (
  event: { sender: Contents; senderFrame: Contents["mainFrame"] },
  method: "ready" | "setInteractive",
  value?: boolean,
) => ScreenNotification[] | Promise<ScreenNotification[]> = () => [];

class Contents extends EventEmitter {
  mainFrame = { url: `${rendererURL}/overlay.html` };
  isDestroyed() {
    return false;
  }
  getURL() {
    return this.mainFrame.url;
  }
  removed: string[] = [];
  send(_channel: string, event: { type: string; id: string }) {
    if (event.type === "remove") this.removed.push(event.id);
  }
  setWindowOpenHandler() {}
}

class Window extends EventEmitter {
  webContents = new Contents();
  destroyed = false;
  visible = false;
  shown = 0;
  constructor() {
    super();
    windows.push(this);
  }
  setAlwaysOnTop() {}
  setContentProtection() {}
  setVisibleOnAllWorkspaces() {}
  mouseCalls: { ignore: boolean; forward?: boolean }[] = [];
  setIgnoreMouseEvents(ignore: boolean, options?: { forward: boolean }) {
    this.mouseCalls.push({ ignore, ...options });
  }
  setBounds() {}
  isDestroyed() {
    return this.destroyed;
  }
  isVisible() {
    return this.visible;
  }
  showInactive() {
    this.visible = true;
    this.shown++;
  }
  hide() {
    this.visible = false;
  }
  destroy() {
    this.destroyed = true;
    this.visible = false;
    this.emit("closed");
  }
  loadURL() {
    return new Promise<void>((_resolve, reject) => {
      rejectLoad = reject;
    });
  }
}

await mock.module("electron", () => ({
  BrowserWindow: Window,
  screen: Object.assign(lifecycle, {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
  }),
  powerMonitor: lifecycle,
  ipcMain: {
    handle: (_channel: string, handler: typeof dispatch) => {
      dispatch = handler;
    },
  },
}));
await mock.module("@substrate/agent-daemon-client/diagnostic-log", () => ({
  createDiagnosticLog: () => () => {},
}));
const { setupScreenNotifications } = await import("./screen-notifications.ts");
let overlayCreations = 0;
const notifications = setupScreenNotifications({
  rendererURL,
  partition: "test",
  preload: "",
  production: true,
  userData: join(tmpdir(), "opencode", `overlay-test-${process.pid}`),
  onWake() {},
  onOverlayCreated() {
    overlayCreations++;
  },
});
notifications.center.post({
  id: "meeting",
  kind: "meeting",
  priority: "normal",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  payload: {
    title: "Meeting",
    startsAt: new Date().toISOString(),
    endsAt: new Date(Date.now() + 60_000).toISOString(),
    calendarName: "Work",
    color: null,
    phase: "upcoming",
    joinable: false,
  },
  actions: ["dismiss"],
});
const first = windows[0]!;
const state = (window: Window) => ({
  visible: window.visible,
  destroyed: window.destroyed,
  shown: window.shown,
});
const ready = (window: Window) =>
  dispatch({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, "ready");
async function scenario() {
  switch (process.argv[2]) {
    case "mouse-work": {
      const [card] = await ready(first);
      for (let i = 0; i < 100; i++) {
        const id = `meeting:${i}`;
        notifications.center.post({ ...card!, id });
        notifications.center.retract(id);
      }
      const callsAfterBurst = first.mouseCalls.length;
      const sender = first.webContents;
      const interactive = (value: boolean) =>
        dispatch({ sender, senderFrame: sender.mainFrame }, "setInteractive", value);
      await interactive(true);
      await interactive(true);
      notifications.center.retract("meeting");
      await interactive(false);
      return {
        callsAfterBurst,
        calls: first.mouseCalls,
        removed: sender.removed,
        overlayCreations,
      };
    }
    case "wrong-document": {
      first.webContents.emit("did-finish-load");
      const before = state(first);
      jest.advanceTimersByTime(10_000);
      return { before, after: state(first) };
    }
    case "ready": {
      const before = state(first);
      const cards = await ready(first);
      jest.advanceTimersByTime(10_000);
      return { before, after: state(first), cards };
    }
    case "hidden-before-ready": {
      notifications.center.retract("meeting");
      await ready(first);
      const beforeClose = state(first);
      jest.advanceTimersByTime(250);
      return { beforeClose, afterClose: state(first) };
    }
    case "recreate": {
      await ready(first);
      lifecycle.emit("display-metrics-changed");
      jest.advanceTimersByTime(500);
      const second = windows[1]!;
      const before = state(second);
      let staleRejected = false;
      try {
        await ready(first);
      } catch {
        staleRejected = true;
      }
      const cards = await ready(second);
      return {
        first: state(first),
        before,
        after: state(second),
        staleRejected,
        cards,
        overlayCreations,
      };
    }
    case "load-failure":
      first.webContents.emit(
        "did-fail-load",
        {},
        -105,
        "Failed",
        `${rendererURL}/overlay.html`,
        true,
      );
      return state(first);
    case "load-rejection":
      rejectLoad(new Error("Load failed"));
      await Promise.resolve();
      return state(first);
    case "crash":
      await ready(first);
      first.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 1 });
      return state(first);
    case "late-failure": {
      const rejectFirst = rejectLoad;
      lifecycle.emit("unlock-screen");
      jest.advanceTimersByTime(500);
      const second = windows[1]!;
      await ready(second);
      rejectFirst(new Error("Old load failed"));
      await Promise.resolve();
      return state(second);
    }
    case "reload": {
      await ready(first);
      first.webContents.emit(
        "did-start-navigation",
        {},
        `${rendererURL}/overlay.html`,
        false,
        true,
      );
      first.webContents.emit("did-finish-load");
      const before = state(first);
      jest.advanceTimersByTime(10_000);
      return { before, after: state(first) };
    }
    case undefined:
    default:
      throw new Error("Unknown overlay scenario");
  }
}
const result = await scenario();
notifications.deactivate();
jest.useRealTimers();
console.log(JSON.stringify(result));
