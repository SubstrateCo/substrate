import * as attentionIPC from "@substrate/contracts/desktop/attention-ipc";
import * as compatibilityIPC from "@substrate/contracts/desktop/compatibility-ipc";
import * as dictationIPC from "@substrate/contracts/desktop/dictation-ipc";
import { exposeBridge } from "@substrate/contracts/desktop/ipc";
import * as localDeviceIPC from "@substrate/contracts/desktop/local-device-ipc";
import * as meetingAlertIPC from "@substrate/contracts/desktop/meeting-alert-ipc";
import * as settingsIPC from "@substrate/contracts/desktop/settings-ipc";
import * as updatesIPC from "@substrate/contracts/desktop/updates-ipc";
import * as windowIPC from "@substrate/contracts/desktop/window-ipc";
import * as cacheIPC from "@substrate/contracts/desktop/workspace-cache-ipc";
import {
  realtimeChannel,
  realtimeEventChannel,
  realtimeMethods,
  type RealtimeAPI,
} from "@substrate/contracts/realtime";

import { exposeMediaBridge } from "./media-preload.ts";
import { observeRenderer } from "./performance-preload.ts";
import { subscribe } from "./preload-events.ts";
import { isTrustedFrame } from "./trusted-frame.ts";
import { setupRenderer } from "@better-auth/electron/preload";
import { contextBridge, ipcRenderer } from "electron";

if (isTrustedFrame()) {
  observeRenderer("workspace");
  setupRenderer();
  const invoke = ipcRenderer.invoke.bind(ipcRenderer);
  const dictation: dictationIPC.DictationAPI = {
    ...exposeBridge(dictationIPC.channel, dictationIPC.methods, invoke),
    onChange: (callback) => subscribe(dictationIPC.statusChannel, callback),
  };
  contextBridge.exposeInMainWorld("substrateDictation", dictation);
  contextBridge.exposeInMainWorld(
    "substrateAttention",
    exposeBridge(attentionIPC.channel, attentionIPC.methods, invoke),
  );
  const realtime: RealtimeAPI = {
    ...exposeBridge(realtimeChannel, realtimeMethods, invoke),
    onEvent: (callback) => subscribe(realtimeEventChannel, callback),
  };
  contextBridge.exposeInMainWorld("substrateRealtime", realtime);
  const windowAPI: windowIPC.DesktopWindowAPI = {
    platform: process.platform,
    production: process.argv.includes("--substrate-production"),
    ...exposeBridge(windowIPC.channel, windowIPC.methods, invoke),
    onFullscreenChange: (callback) => subscribe(windowIPC.fullscreenChannel, callback),
  };
  contextBridge.exposeInMainWorld("substrateWindow", windowAPI);
  exposeMediaBridge();
  contextBridge.exposeInMainWorld(
    "substrateMeetingAlert",
    exposeBridge(meetingAlertIPC.channel, meetingAlertIPC.methods, invoke),
  );
  const settings: settingsIPC.DesktopSettingsAPI = exposeBridge(
    settingsIPC.channel,
    settingsIPC.methods,
    invoke,
  );
  contextBridge.exposeInMainWorld("substrateDesktopSettings", settings);
  contextBridge.exposeInMainWorld(
    "substrateWorkspaceCache",
    exposeBridge(cacheIPC.channel, cacheIPC.methods, invoke),
  );
  const compatibility: compatibilityIPC.DesktopCompatibilityAPI = {
    ...exposeBridge(compatibilityIPC.channel, compatibilityIPC.methods, invoke),
    onChange: (callback) => subscribe(compatibilityIPC.statusChannel, callback),
  };
  contextBridge.exposeInMainWorld("substrateCompatibility", compatibility);
  const updates: updatesIPC.DesktopUpdatesAPI = {
    ...exposeBridge(updatesIPC.channel, updatesIPC.methods, invoke),
    onChange: (callback) => subscribe(updatesIPC.statusChannel, callback),
    onPrepare: (callback) =>
      subscribe<{ id: string }>(updatesIPC.prepareChannel, (value) => {
        void Promise.resolve()
          .then(callback)
          .then(
            (ready) => ipcRenderer.send(updatesIPC.prepareReplyChannel, { id: value.id, ready }),
            () => ipcRenderer.send(updatesIPC.prepareReplyChannel, { id: value.id, ready: false }),
          );
      }),
  };
  contextBridge.exposeInMainWorld("substrateUpdates", updates);
  const localDevice: localDeviceIPC.LocalDeviceAPI = {
    ...exposeBridge(localDeviceIPC.channel, localDeviceIPC.methods, invoke),
    onStatusChange: (callback) => subscribe(localDeviceIPC.statusChannel, callback),
  };
  contextBridge.exposeInMainWorld("substrateLocalDevice", localDevice);
}
