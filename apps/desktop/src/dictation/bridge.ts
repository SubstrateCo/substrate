import * as dictationIPC from "@substrate/contracts/desktop/dictation-ipc";
import { handleBridge } from "@substrate/contracts/desktop/ipc";

import { trustedSender } from "../shell/trusted-sender.ts";
import { emitToRenderer } from "../transport/realtime-events.ts";
import { connectHex, hexInstalled } from "./discovery.ts";
import { createDictationService } from "./service.ts";
import { ipcMain, type BrowserWindow } from "electron";

export function registerDictationBridge(options: {
  getWindow: () => BrowserWindow | undefined;
  rendererURL: string;
  preference: () => boolean | undefined;
  savePreference: (enabled: boolean) => void;
}) {
  const service = createDictationService({
    installed: hexInstalled,
    connect: connectHex,
    preference: options.preference,
    savePreference: options.savePreference,
    changed: (status) =>
      emitToRenderer(options.getWindow(), dictationIPC.statusChannel, status, options.rendererURL),
  });
  const dispatch = handleBridge(dictationIPC.channel, dictationIPC.methods, {
    get: service.get,
    setEnabled: service.setEnabled,
    start: ({ id }) => service.start(id),
    finish: ({ id }) => service.finish(id),
    cancel: ({ id }) => service.cancel(id),
  });
  ipcMain.handle(dictationIPC.channel, (event, method, value) => {
    if (!trustedSender(event, options.getWindow()?.webContents, options.rendererURL))
      throw new Error("Dictation unavailable.");
    return dispatch(method, value);
  });
  return service;
}
