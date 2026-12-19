import {
  agentWorkChangeChannel,
  type AgentWorkChange,
} from "@substrate/contracts/agent-work/desktop";
import * as agentWorkIPC from "@substrate/contracts/agent-work/ipc";
import * as attentionIPC from "@substrate/contracts/desktop/attention-ipc";
import * as compatibilityIPC from "@substrate/contracts/desktop/compatibility-ipc";
import * as dictationIPC from "@substrate/contracts/desktop/dictation-ipc";
import { exposeBridge } from "@substrate/contracts/desktop/ipc";
import * as meetingAlertIPC from "@substrate/contracts/desktop/meeting-alert-ipc";
import * as settingsIPC from "@substrate/contracts/desktop/settings-ipc";
import * as updatesIPC from "@substrate/contracts/desktop/updates-ipc";
import * as windowIPC from "@substrate/contracts/desktop/window-ipc";
import * as cacheIPC from "@substrate/contracts/desktop/workspace-cache-ipc";
import * as harnessIPC from "@substrate/contracts/harness/ipc";
import * as interfacesIPC from "@substrate/contracts/interfaces/ipc";
import {
  realtimeChannel,
  realtimeEventChannel,
  realtimeMethods,
  type RealtimeAPI,
  type RealtimeUpdate,
} from "@substrate/contracts/realtime";

import { exposeMediaBridge } from "./media-preload.ts";
import { observeRenderer } from "./performance-preload.ts";
import { isTrustedFrame } from "./trusted-frame.ts";
import { setupRenderer } from "@better-auth/electron/preload";
import { contextBridge, ipcRenderer } from "electron";

if (isTrustedFrame()) {
  observeRenderer("workspace");
  setupRenderer();
  const dictation: dictationIPC.DictationAPI = {
    ...exposeBridge(
      dictationIPC.channel,
      dictationIPC.methods,
      ipcRenderer.invoke.bind(ipcRenderer),
    ),
    onChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, status: dictationIPC.DictationStatus) =>
        callback(status);
      ipcRenderer.on(dictationIPC.statusChannel, listener);
      return () => ipcRenderer.removeListener(dictationIPC.statusChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateDictation", dictation);
  contextBridge.exposeInMainWorld(
    "substrateAttention",
    exposeBridge(attentionIPC.channel, attentionIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
  );
  const realtime: RealtimeAPI = {
    ...exposeBridge(realtimeChannel, realtimeMethods, ipcRenderer.invoke.bind(ipcRenderer)),
    onEvent: (callback: (event: RealtimeUpdate) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, value: RealtimeUpdate) =>
        callback(value);
      ipcRenderer.on(realtimeEventChannel, listener);
      return () => ipcRenderer.removeListener(realtimeEventChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateRealtime", realtime);
  const windowAPI: windowIPC.DesktopWindowAPI = {
    platform: process.platform,
    production: process.argv.includes("--substrate-production"),
    ...exposeBridge(windowIPC.channel, windowIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onFullscreenChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: boolean) => callback(value);
      ipcRenderer.on(windowIPC.fullscreenChannel, listener);
      return () => ipcRenderer.removeListener(windowIPC.fullscreenChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateWindow", windowAPI);
  exposeMediaBridge();
  contextBridge.exposeInMainWorld(
    "substrateMeetingAlert",
    exposeBridge(
      meetingAlertIPC.channel,
      meetingAlertIPC.methods,
      ipcRenderer.invoke.bind(ipcRenderer),
    ),
  );
  const settings: settingsIPC.DesktopSettingsAPI = exposeBridge(
    settingsIPC.channel,
    settingsIPC.methods,
    ipcRenderer.invoke.bind(ipcRenderer),
  );
  contextBridge.exposeInMainWorld("substrateDesktopSettings", settings);
  contextBridge.exposeInMainWorld(
    "substrateWorkspaceCache",
    exposeBridge(cacheIPC.channel, cacheIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
  );
  const compatibility: compatibilityIPC.DesktopCompatibilityAPI = {
    ...exposeBridge(
      compatibilityIPC.channel,
      compatibilityIPC.methods,
      ipcRenderer.invoke.bind(ipcRenderer),
    ),
    onChange: (callback) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        value: compatibilityIPC.DesktopCompatibilityState,
      ) => callback(value);
      ipcRenderer.on(compatibilityIPC.statusChannel, listener);
      return () => ipcRenderer.removeListener(compatibilityIPC.statusChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateCompatibility", compatibility);
  const updates: updatesIPC.DesktopUpdatesAPI = {
    ...exposeBridge(updatesIPC.channel, updatesIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: updatesIPC.DesktopUpdateStatus) =>
        callback(value);
      ipcRenderer.on(updatesIPC.statusChannel, listener);
      return () => ipcRenderer.removeListener(updatesIPC.statusChannel, listener);
    },
    onPrepare: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: { id: string }) => {
        void Promise.resolve()
          .then(callback)
          .then(
            (ready) => ipcRenderer.send(updatesIPC.prepareReplyChannel, { id: value.id, ready }),
            () => ipcRenderer.send(updatesIPC.prepareReplyChannel, { id: value.id, ready: false }),
          );
      };
      ipcRenderer.on(updatesIPC.prepareChannel, listener);
      return () => ipcRenderer.removeListener(updatesIPC.prepareChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateUpdates", updates);
  const api: harnessIPC.HarnessAPI = {
    ...exposeBridge(harnessIPC.channel, harnessIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onStatusChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, change: harnessIPC.HarnessChange) =>
        callback(change);
      ipcRenderer.on(harnessIPC.statusChangeChannel, listener);
      return () => ipcRenderer.removeListener(harnessIPC.statusChangeChannel, listener);
    },
    onAuthChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, change: harnessIPC.HarnessChange) =>
        callback(change);
      ipcRenderer.on(harnessIPC.authChangeChannel, listener);
      return () => ipcRenderer.removeListener(harnessIPC.authChangeChannel, listener);
    },
    onSkillsChange: (callback) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        change: harnessIPC.HarnessSkillsChange,
      ) => callback(change);
      ipcRenderer.on(harnessIPC.skillsChangeChannel, listener);
      return () => ipcRenderer.removeListener(harnessIPC.skillsChangeChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateHarness", api);
  contextBridge.exposeInMainWorld(
    "substrateInterfaces",
    exposeBridge(
      interfacesIPC.channel,
      interfacesIPC.methods,
      ipcRenderer.invoke.bind(ipcRenderer),
    ),
  );
  contextBridge.exposeInMainWorld("substrateAgentWork", {
    ...exposeBridge(
      agentWorkIPC.channel,
      agentWorkIPC.methods,
      ipcRenderer.invoke.bind(ipcRenderer),
    ),
    onChange: (callback: (change: AgentWorkChange) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, value: AgentWorkChange) =>
        callback(value);
      ipcRenderer.on(agentWorkChangeChannel, listener);
      return () => ipcRenderer.removeListener(agentWorkChangeChannel, listener);
    },
  });
}
