import { allowedMediaPermission } from "./media-policy.ts";
import { allowsMeetingPopout, bundledApplicationURL, navigationTarget } from "./navigation.ts";
import { attachTitleBar, titleBarOptions } from "./title-bar/title-bar.ts";
import { BrowserWindow, shell, type Session, type WebContents } from "electron";

export function createShellWindow(options: {
  name: string;
  icon: string;
  production: boolean;
  rendererURL: string;
  partition: string;
  preload: string;
  startHidden: boolean;
  errorPageURL: string;
  errorPage: string;
  shouldHide(): boolean;
  onClosed(): void;
  onNavigation(): void;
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
    ...titleBarOptions(),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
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
  window.once("ready-to-show", () => {
    if (!options.startHidden) window.show();
  });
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
    if (allowsMeetingPopout(url, frameName, window.webContents.getURL(), options.rendererURL))
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          title: "Meeting — Substrate",
          autoHideMenuBar: true,
          minWidth: 360,
          minHeight: 400,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            backgroundThrottling: false,
            preload: "",
          },
        },
      };
    if (target(url) === "internal") void window.loadURL(url).catch(console.error);
    else openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("did-create-window", (child) => {
    // The child is a blank presentation surface, never another app or an auth context.
    child.webContents.on("will-navigate", (event) => event.preventDefault());
    child.webContents.on("will-redirect", (event) => event.preventDefault());
    child.webContents.on("will-attach-webview", (event) => event.preventDefault());
    child.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    const close = () => {
      if (!child.isDestroyed()) child.destroy();
    };
    const navigated = (
      _event: Electron.Event,
      _url: string,
      isInPlace: boolean,
      isMainFrame: boolean,
    ) => {
      if (!isInPlace && isMainFrame) close();
    };
    window.webContents.on("did-start-navigation", navigated);
    window.once("closed", close);
    child.once("closed", () => {
      window.webContents.removeListener("did-start-navigation", navigated);
      window.removeListener("closed", close);
    });
  });
  window.webContents.on("will-attach-webview", (event) => event.preventDefault());
  window.webContents.on("did-fail-load", (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && target(url) === "internal")
      void window.loadFile(options.errorPage).catch(console.error);
  });
  return window;
}

export function configurePermissions(
  desktopSession: Session,
  getWindow: () => BrowserWindow | undefined,
  rendererURL: string,
  allowDisplayCapture: (contents: WebContents) => boolean = () => false,
) {
  desktopSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(
      contents === getWindow()?.webContents &&
        navigationTarget(contents.getURL(), rendererURL) === "internal" &&
        allowedMediaPermission(permission, details, rendererURL, () =>
          allowDisplayCapture(contents),
        ),
    );
  });
  desktopSession.setPermissionCheckHandler(
    (contents, permission, origin, details) =>
      contents !== null &&
      contents === getWindow()?.webContents &&
      navigationTarget(contents.getURL(), rendererURL) === "internal" &&
      navigationTarget(origin, rendererURL) === "internal" &&
      allowedMediaPermission(permission, details, rendererURL),
  );
}
