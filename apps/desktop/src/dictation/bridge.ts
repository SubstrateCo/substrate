import * as dictationIPC from "@substrate/contracts/desktop/dictation-ipc";
import { handleBridge } from "@substrate/contracts/desktop/ipc";

import { trustedSender } from "../shell/trusted-sender.ts";
import { emitToRenderer } from "../transport/realtime/events.ts";
import { connectHex, connectHexEndpoint, hexInstalled } from "./discovery.ts";
import { hexClient, transcribeHex } from "./hex-client.ts";
import { createDictationService } from "./service.ts";
import { ipcMain, type BrowserWindow } from "electron";

export function registerDictationBridge(options: {
  getWindow: () => BrowserWindow | undefined;
  rendererURL: string;
  preference: () => boolean | undefined;
  savePreference: (enabled: boolean) => void;
}) {
  const transcriptions = new Map<string, AbortController>();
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
    cancel: async ({ id }) => {
      transcriptions.get(id)?.abort();
      await service.cancel(id);
    },
    transcribe: async ({ id, audio }) => {
      if (transcriptions.size)
        throw new Error("Another transcription is already running on this computer.");
      const controller = new AbortController();
      transcriptions.set(id, controller);
      try {
        const endpoint = await connectHexEndpoint();
        controller.signal.throwIfAborted();
        await hexClient(endpoint).ready(false);
        controller.signal.throwIfAborted();
        return await transcribeHex(endpoint, audio, controller.signal);
      } finally {
        transcriptions.delete(id);
      }
    },
  });
  ipcMain.handle(dictationIPC.channel, (event, method, value) => {
    if (!trustedSender(event, options.getWindow()?.webContents, options.rendererURL))
      throw new Error("Dictation unavailable.");
    return dispatch(method, value);
  });
  return {
    ...service,
    async cancel() {
      for (const controller of transcriptions.values()) controller.abort();
      await service.cancel();
    },
  };
}
