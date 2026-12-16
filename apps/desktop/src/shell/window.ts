import { allowedMediaPermission } from "./media-policy.ts";
import {
  allowsMeetingWindow,
  bundledApplicationURL,
  isMeetingWindowURL,
  navigationTarget,
} from "./navigation.ts";
import { attachTitleBar, titleBarOptions } from "./title-bar/title-bar.ts";
import { BrowserWindow, shell, type Session, type WebContents } from "electron";

export function createShellWindow(options: {
  name: string;
  icon: string;
  production: boolean;
  rendererURL: string;
  partition: string;
  preload: string;
  meetingPreload: string;
  startHidden: boolean;
  errorPageURL: string;
  errorPage: string;
  shouldHide(): boolean;
  onClosed(): void;
  onNavigation(): void;
  onMeetingWindow(window: BrowserWindow | undefined): void;
}) {
  const target = (url: string) => navigationTarget(url, options.rendererURL);
  const openExternal = (url: string) => {
    if (target(url) === "external") void shell.openExternal(url).catch(console.error);
  };
  const window = new BrowserWindow({
    title: options.name,
    icon: options.icon,
    width: 1440,
    height: 960,
    minWidth: 320,
    minHeight: 568,
    show: false,
    paintWhenInitiallyHidden: !options.startHidden,
    ...titleBarOptions(),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      partition: options.partition,
      preload: options.preload,
      additionalArguments: [
        `--substrate-origin=${options.rendererURL}`,
        ...(options.production ? ["--substrate-production"] : []),
      ],
    },
  });
  attachTitleBar(window, options.rendererURL);
  window.on("page-title-updated", (event, title) => {
    event.preventDefault();
    window.setTitle(title && title !== "Substrate" ? `${title} — ${options.name}` : options.name);
  });
  window.setMenuBarVisibility(false);
  if (!options.startHidden) window.once("ready-to-show", () => window.show());
  window.on("close", (event) => {
    if (!options.shouldHide()) return;
    event.preventDefault();
    window.hide();
  });
  window.on("closed", () => options.onClosed());
  window.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) options.onNavigation();
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (
      url === `${bundledApplicationURL}/` &&
      window.webContents.getURL() === options.errorPageURL
    ) {
      event.preventDefault();
      void window.loadURL(options.rendererURL).catch(console.error);
      return;
    }
    if (target(url) !== "internal") {
      event.preventDefault();
      openExternal(url);
    }
  });
  window.webContents.on("will-redirect", (event, url) => {
    if (target(url) !== "internal") event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (allowsMeetingWindow(url, frameName, window.webContents.getURL(), options.rendererURL))
      return {
        action: "allow",
        // A workspace reload deletes its render view, but must not end the call.
        outlivesOpener: true,
        overrideBrowserWindowOptions: {
          title: "Meeting — Substrate",
          icon: options.icon,
          autoHideMenuBar: true,
          minWidth: 360,
          minHeight: 400,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            backgroundThrottling: false,
            partition: options.partition,
            // Only the media bridge. Every other bridge stays with the workspace window.
            preload: options.meetingPreload,
            additionalArguments: [`--substrate-origin=${options.rendererURL}`],
          },
        },
      };
    if (target(url) === "internal") void window.loadURL(url).catch(console.error);
    else openExternal(url);
    return { action: "deny" };
  });
  let meetingWindow: BrowserWindow | undefined;
  window.webContents.on("did-create-window", (child) => {
    // The child shows only the meeting route. It never becomes another app or an auth context.
    // Electron reports the first load of the opened URL here too, so the meeting route must pass.
    child.webContents.on("will-navigate", (event, url) => {
      if (!isMeetingWindowURL(url, options.rendererURL)) event.preventDefault();
    });
    child.webContents.on("will-redirect", (event) => event.preventDefault());
    child.webContents.on("will-attach-webview", (event) => event.preventDefault());
    // Reloading this renderer drops its media; the View menu reloads only the workspace.
    child.webContents.on("before-input-event", (event, input) => {
      if (
        input.type === "keyDown" &&
        (input.key === "F5" ||
          ((input.control || input.meta) && !input.alt && input.key.toLowerCase() === "r"))
      )
        event.preventDefault();
    });
    child.webContents.setWindowOpenHandler(({ url }) => {
      openExternal(url);
      return { action: "deny" };
    });
    meetingWindow = child;
    options.onMeetingWindow(child);
    const close = () => {
      if (!child.isDestroyed()) child.destroy();
    };
    window.once("closed", close);
    child.once("closed", () => {
      window.removeListener("closed", close);
      if (meetingWindow === child) {
        meetingWindow = undefined;
        options.onMeetingWindow(undefined);
      }
    });
  });
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  window.webContents.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && target(url) === "internal")
      void window.loadFile(options.errorPage).catch(console.error);
  });
  return window;
}

/** True when `contents` belongs to one of the app's renderer windows: workspace or meeting. */
function isAppContents(
  contents: WebContents | null,
  windows: (BrowserWindow | undefined)[],
): contents is WebContents {
  return (
    contents !== null &&
    windows.some((window) => !!window && !window.isDestroyed() && window.webContents === contents)
  );
}

export function configurePermissions(
  desktopSession: Session,
  getWindows: () => (BrowserWindow | undefined)[],
  rendererURL: string,
  allowDisplayCapture: (contents: WebContents) => boolean = () => false,
) {
  desktopSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      isAppContents(contents, getWindows()) &&
        navigationTarget(contents.getURL(), rendererURL) === "internal" &&
        allowedMediaPermission(permission, details, rendererURL, () =>
          allowDisplayCapture(contents),
        ),
    );
  });
  desktopSession.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      isAppContents(contents, getWindows()) &&
      navigationTarget(contents.getURL(), rendererURL) === "internal" &&
      navigationTarget(origin, rendererURL) === "internal" &&
      allowedMediaPermission(permission, details, rendererURL),
  );
}
