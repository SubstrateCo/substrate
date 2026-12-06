import { exposeBridge } from "@substrate/contracts/desktop/ipc";
import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media";
import * as mediaIPC from "@substrate/contracts/desktop/media-ipc";

import { contextBridge, ipcRenderer } from "electron";

/** Exposes the screen-capture bridge as `substrateMedia`, in the workspace and meeting windows. */
export function exposeMediaBridge() {
  const media: DesktopMediaAPI = {
    ...exposeBridge(mediaIPC.channel, mediaIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onScreenCaptureRequest: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: ScreenCaptureRequest) =>
        callback(value);
      ipcRenderer.on(mediaIPC.screenCaptureRequestChannel, listener);
      return () => ipcRenderer.removeListener(mediaIPC.screenCaptureRequestChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateMedia", media);
}
