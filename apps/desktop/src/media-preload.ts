import { exposeBridge } from "@substrate/contracts/desktop/ipc";
import * as mediaIPC from "@substrate/contracts/desktop/media-ipc";

import { subscribe } from "./preload-events.ts";
import { contextBridge, ipcRenderer } from "electron";

/** Exposes the screen-capture bridge as `substrateMedia`, in the workspace and meeting windows. */
export function exposeMediaBridge() {
  const media: mediaIPC.DesktopMediaAPI = {
    ...exposeBridge(mediaIPC.channel, mediaIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onScreenCaptureRequest: (callback) => subscribe(mediaIPC.screenCaptureRequestChannel, callback),
    onScreenCaptureEnded: (callback) => subscribe(mediaIPC.screenCaptureEndedChannel, callback),
  };
  contextBridge.exposeInMainWorld("substrateMedia", media);
}
