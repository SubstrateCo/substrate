import { exposeBridge } from "@substrate/contracts/desktop/ipc";
import * as mediaIPC from "@substrate/contracts/desktop/media-ipc";

import { contextBridge, ipcRenderer } from "electron";

/** Exposes the screen-capture bridge as `substrateMedia`, in the workspace and meeting windows. */
export function exposeMediaBridge() {
  const media: mediaIPC.DesktopMediaAPI = {
    ...exposeBridge(mediaIPC.channel, mediaIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onScreenCaptureRequest: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: mediaIPC.ScreenCaptureRequest) =>
        callback(value);
      ipcRenderer.on(mediaIPC.screenCaptureRequestChannel, listener);
      return () => ipcRenderer.removeListener(mediaIPC.screenCaptureRequestChannel, listener);
    },
    onScreenCaptureEnded: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, requestId: string) =>
        callback(requestId);
      ipcRenderer.on(mediaIPC.screenCaptureEndedChannel, listener);
      return () => ipcRenderer.removeListener(mediaIPC.screenCaptureEndedChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateMedia", media);
}
