import { exposeBridge } from "@substrate/contracts/desktop/ipc";
import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media";
import * as mediaIPC from "@substrate/contracts/desktop/media-ipc";

import { isTrustedFrame } from "./trusted-frame.ts";
import { contextBridge, ipcRenderer } from "electron";

// The meeting window needs only the screen-capture bridge. The workspace window keeps the rest.
if (isTrustedFrame()) {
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
