import { handleBridge } from "@substrate/contracts/desktop/ipc";
import type {
  ScreenCaptureFailure,
  ScreenCaptureRequest,
} from "@substrate/contracts/desktop/media";
import * as mediaIPC from "@substrate/contracts/desktop/media-ipc";

import { navigationTarget } from "../navigation.ts";
import { trustedSender } from "../trusted-sender.ts";
import { createScreenCaptureIntent } from "./intent.ts";
import { createScreenCaptureSelection } from "./selection.ts";
import {
  desktopCapturer,
  ipcMain,
  systemPreferences,
  type BrowserWindow,
  type DesktopCapturerSource,
  type Session,
  type WebFrameMain,
} from "electron";

export function configureScreenCapture(
  desktopSession: Session,
  getWindows: () => (BrowserWindow | undefined)[],
  rendererURL: string,
) {
  const appContents = () =>
    getWindows().flatMap((window) => (window && !window.isDestroyed() ? [window.webContents] : []));
  const selection = createScreenCaptureSelection<WebFrameMain, DesktopCapturerSource>();
  const intent = createScreenCaptureIntent<WebFrameMain>();
  const failures = new WeakMap<WebFrameMain, ScreenCaptureFailure>();
  let choosing = false;
  let releaseIntent = () => {};
  const clearIntent = () => {
    releaseIntent();
    intent.cancel();
  };
  ipcMain.handle(mediaIPC.channel, (event, method, value) => {
    if (!appContents().some((contents) => trustedSender(event, contents, rendererURL)))
      throw new Error("Untrusted media request.");
    return handleBridge(mediaIPC.channel, mediaIPC.methods, {
      beginScreenCapture: () => {
        if (!event.senderFrame || choosing || !intent.begin(event.senderFrame))
          throw new Error("Screen capture already pending.");
        failures.delete(event.senderFrame);
        releaseIntent();
        const contents = event.sender;
        const onNavigation = (
          _event: Electron.Event,
          _url: string,
          inPlace: boolean,
          mainFrame: boolean,
        ) => {
          if (mainFrame && !inPlace) clearIntent();
        };
        const cancel = () => clearIntent();
        const timeout = setTimeout(cancel, 5_000);
        releaseIntent = () => {
          clearTimeout(timeout);
          contents.removeListener("did-start-navigation", onNavigation);
          contents.removeListener("destroyed", cancel);
          contents.removeListener("render-process-gone", cancel);
        };
        contents.on("did-start-navigation", onNavigation);
        contents.once("destroyed", cancel);
        contents.once("render-process-gone", cancel);
      },
      getScreenCaptureFailure: () =>
        event.senderFrame ? (failures.get(event.senderFrame) ?? null) : null,
      selectScreenCapture: ({ requestId, sourceId }) =>
        event.senderFrame !== null && selection.select(event.senderFrame, requestId, sourceId),
    })(method, value);
  });
  // Do not use useSystemPicker: it bypasses this handler and its frame/gesture checks.
  desktopSession.setDisplayMediaRequestHandler((request, callback) => {
    // SAFETY: Electron 43 accepts the documented null denial, but omits it from its types.
    const respond = callback as (streams: Electron.Streams | null) => void;
    const frame = request.frame;
    const contents = appContents().find((item) => item.mainFrame === frame);
    const current = () =>
      !!contents &&
      !contents.isDestroyed() &&
      appContents().includes(contents) &&
      contents.session === desktopSession &&
      frame !== null &&
      !frame.detached &&
      frame === contents.mainFrame &&
      navigationTarget(frame.url, rendererURL) === "internal" &&
      navigationTarget(request.securityOrigin, rendererURL) === "internal";
    const requestedByUser = request.videoRequested && request.userGesture;
    if (!contents || !frame || !current()) {
      if (frame) failures.set(frame, "interrupted");
      respond(null);
      return;
    }
    if (!requestedByUser || !intent.take(frame)) {
      failures.set(frame, "interrupted");
      respond(null);
      return;
    }
    clearIntent();
    choosing = true;
    let settled = false;
    const onNavigation = (
      _event: Electron.Event,
      _url: string,
      inPlace: boolean,
      mainFrame: boolean,
    ) => {
      if (mainFrame && !inPlace) selection.cancel();
    };
    const cancel = () => selection.cancel();
    const complete = (
      source: DesktopCapturerSource | undefined,
      failure?: ScreenCaptureFailure,
    ) => {
      if (settled) return;
      settled = true;
      choosing = false;
      clearTimeout(timeout);
      contents.removeListener("did-start-navigation", onNavigation);
      contents.removeListener("destroyed", cancel);
      contents.removeListener("render-process-gone", cancel);
      if (source && current()) respond({ video: source });
      else {
        failures.set(frame, failure ?? "interrupted");
        respond(null);
      }
    };
    const timeout = setTimeout(() => selection.cancel("timed-out"), 60_000);
    const available: DesktopCapturerSource[] = [];
    const requestId = selection.begin(frame, available, current, complete);
    if (!requestId) {
      choosing = false;
      clearTimeout(timeout);
      failures.set(frame, "interrupted");
      respond(null);
      return;
    }
    contents.on("did-start-navigation", onNavigation);
    contents.once("destroyed", cancel);
    contents.once("render-process-gone", cancel);
    void desktopCapturer
      .getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 480, height: 270 },
      })
      .then((sources) => {
        if (settled) return;
        if (!current()) {
          selection.cancel();
          return;
        }
        if (sources.length === 0) {
          selection.cancel(
            process.platform === "darwin" &&
              systemPreferences.getMediaAccessStatus("screen") === "denied"
              ? "permission-denied"
              : "no-sources",
          );
          return;
        }
        // Keep the source objects in main. Renderer IDs can only choose from this request.
        available.push(...sources);
        const payload: ScreenCaptureRequest = {
          requestId,
          sources: sources.map((source) => ({
            id: source.id,
            kind: source.id.startsWith("screen:") ? "screen" : "window",
            name: source.name,
            thumbnail: source.thumbnail.toDataURL(),
          })),
          systemAudio: false,
        };
        frame.send(mediaIPC.screenCaptureRequestChannel, payload);
      })
      .catch(() => {
        if (!settled)
          selection.cancel(
            process.platform === "darwin" &&
              systemPreferences.getMediaAccessStatus("screen") === "denied"
              ? "permission-denied"
              : "unavailable",
          );
      });
  });
  return (contents: Electron.WebContents) =>
    appContents().includes(contents) &&
    contents.session === desktopSession &&
    !contents.isDestroyed() &&
    intent.permit(contents.mainFrame);
}
