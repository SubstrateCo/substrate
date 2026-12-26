import { mock } from "bun:test";
import type { BrowserWindowConstructorOptions, WindowOpenHandlerResponse } from "electron";
import { EventEmitter } from "node:events";

const rendererURL = "http://localhost:3000";
class Contents extends EventEmitter {
  openHandler?: (details: { url: string; frameName: string }) => WindowOpenHandlerResponse;
  getURL() {
    return `${rendererURL}/messages`;
  }
  getZoomFactor() {
    return 1;
  }
  send() {}
  setWindowOpenHandler(handler: Contents["openHandler"]) {
    this.openHandler = handler;
  }
}

const windows: Window[] = [];
class Window extends EventEmitter {
  webContents = new Contents();
  destroyed = false;
  readonly options: BrowserWindowConstructorOptions;
  constructor(options: BrowserWindowConstructorOptions = {}) {
    super();
    this.options = options;
    windows.push(this);
  }
  setMenuBarVisibility() {}
  setTitleBarOverlay() {}
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
}

await mock.module("electron", () => ({
  BrowserWindow: Window,
  shell: {},
  ipcMain: {},
  nativeTheme: Object.assign(new EventEmitter(), { themeSource: "dark" }),
}));
const { createShellWindow } = await import("./window.ts");
let registered: unknown;
const workspace = createShellWindow({
  name: "Substrate",
  icon: "",
  production: false,
  rendererURL,
  partition: "test",
  preload: "",
  meetingPreload: "",
  startHidden: process.argv[2] === "tray",
  errorPageURL: "",
  errorPage: "",
  shouldHide: () => false,
  onClosed() {},
  onNavigation() {},
  onMeetingWindow: (child) => {
    registered = child;
  },
});
const meeting = new Window();
workspace.webContents.emit("did-create-window", meeting);

switch (process.argv[2]) {
  case "replace": {
    const replacement = new Window();
    workspace.webContents.emit("did-create-window", replacement);
    meeting.destroy();
    console.log(JSON.stringify({ registered: registered === replacement }));
    break;
  }
  case "tray": {
    const options = windows[0]!.options;
    const meetingOptions = windows[0]!.webContents.openHandler?.({
      url: `${rendererURL}/meeting?workspaceId=org&conversationId=channel`,
      frameName: "substrate-meeting",
    }).overrideBrowserWindowOptions;
    console.log(
      JSON.stringify({
        startupPaint: options.paintWhenInitiallyHidden ?? true,
        throttleWorkspace: options.webPreferences?.backgroundThrottling ?? true,
        throttleMeeting: meetingOptions?.webPreferences?.backgroundThrottling ?? true,
      }),
    );
    break;
  }
  case "refresh":
    workspace.webContents.emit("did-start-navigation", {}, `${rendererURL}/messages`, false, true);
    console.log(
      JSON.stringify({ destroyed: meeting.destroyed, registered: registered === meeting }),
    );
    break;
  case "open": {
    const response = windows[0]?.webContents.openHandler?.({
      url: `${rendererURL}/meeting?workspaceId=org&conversationId=channel`,
      frameName: "substrate-meeting",
    });
    console.log(
      JSON.stringify({ action: response?.action, outlivesOpener: response?.outlivesOpener }),
    );
    break;
  }
  case "close":
    workspace.webContents.emit("did-start-navigation", {}, `${rendererURL}/messages`, false, true);
    workspace.emit("closed");
    console.log(JSON.stringify({ destroyed: meeting.destroyed, registered: !!registered }));
    break;
  case "shortcuts": {
    const blocked: string[] = [];
    const allowed: string[] = [];
    for (const shortcut of [
      "F5",
      "Control+R",
      "Control+Shift+R",
      "Meta+R",
      "Meta+Shift+R",
      "R",
      "Control+C",
      "Alt+R",
    ]) {
      const event = {
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      meeting.webContents.emit("before-input-event", event, {
        type: "keyDown",
        key: shortcut.split("+").at(-1),
        control: shortcut.includes("Control+"),
        meta: shortcut.includes("Meta+"),
        shift: shortcut.includes("Shift+"),
        alt: shortcut.includes("Alt+"),
      });
      (event.defaultPrevented ? blocked : allowed).push(shortcut);
    }
    console.log(JSON.stringify({ blocked, allowed }));
    break;
  }
  case undefined:
  default:
    throw new Error("Unknown meeting window scenario");
}
