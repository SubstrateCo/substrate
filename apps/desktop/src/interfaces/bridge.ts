import { handleBridge } from "@substrate/contracts/desktop/ipc";
import * as interfacesIPC from "@substrate/contracts/interfaces/ipc";

import { trustedSender } from "../shell/trusted-sender.ts";
import { interfaceWebFetch } from "./web-fetch.ts";
import { ipcMain, type BrowserWindow } from "electron";

/** Web requests from interface scripts, made here so the renderer's CORS and CSP do not apply. */
export function registerInterfacesBridge(
  rendererURL: string,
  getWindow: () => BrowserWindow | undefined,
) {
  const dispatch = handleBridge(interfacesIPC.channel, interfacesIPC.methods, {
    fetch: ({ hosts, request }) => interfaceWebFetch(hosts, request),
  });
  ipcMain.handle(interfacesIPC.channel, (event, method, value) => {
    if (!trustedSender(event, getWindow()?.webContents, rendererURL))
      throw new Error("Interfaces unavailable.");
    return dispatch(method, value);
  });
}
