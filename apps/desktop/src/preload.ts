import {
  agentWorkChangeChannel,
  agentWorkChannel,
  type AgentWorkChange,
} from "@substrate/contracts/agent-work/desktop";
import * as agentWorkIPC from "@substrate/contracts/agent-work/ipc";
import * as attentionIPC from "@substrate/contracts/desktop/attention-ipc";
import * as dictationIPC from "@substrate/contracts/desktop/dictation-ipc";
import { exposeBridge } from "@substrate/contracts/desktop/ipc";
import type { DesktopMediaAPI, ScreenCaptureRequest } from "@substrate/contracts/desktop/media";
import * as mediaIPC from "@substrate/contracts/desktop/media-ipc";
import * as meetingAlertIPC from "@substrate/contracts/desktop/meeting-alert-ipc";
import * as settingsIPC from "@substrate/contracts/desktop/settings-ipc";
import * as updatesIPC from "@substrate/contracts/desktop/updates-ipc";
import {
  desktopSettingsChannel,
  fullscreenChannel,
  windowChannel,
  type DesktopSettingsAPI,
  type DesktopWindowAPI,
} from "@substrate/contracts/desktop/window";
import * as windowIPC from "@substrate/contracts/desktop/window-ipc";
import * as harnessIPC from "@substrate/contracts/harness/ipc";
import * as interfacesIPC from "@substrate/contracts/interfaces/ipc";
import {
  realtimeChannel,
  realtimeEventChannel,
  type RealtimeAPI,
  type RealtimeUpdate,
} from "@substrate/contracts/realtime";
import * as realtimeIPC from "@substrate/contracts/realtime/ipc";

import { isTrustedFrame } from "./trusted-frame.ts";
import { setupRenderer } from "@better-auth/electron/preload";
import { contextBridge, ipcRenderer } from "electron";

if (isTrustedFrame()) {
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
    ...exposeBridge(realtimeChannel, realtimeIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onEvent: (callback: (event: RealtimeUpdate) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, value: RealtimeUpdate) =>
        callback(value);
      ipcRenderer.on(realtimeEventChannel, listener);
      return () => ipcRenderer.removeListener(realtimeEventChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateRealtime", realtime);
  const windowAPI: DesktopWindowAPI = {
    platform: process.platform,
    production: process.argv.includes("--substrate-production"),
    ...exposeBridge(windowChannel, windowIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onFullscreenChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: boolean) => callback(value);
      ipcRenderer.on(fullscreenChannel, listener);
      return () => ipcRenderer.removeListener(fullscreenChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateWindow", windowAPI);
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
  contextBridge.exposeInMainWorld(
    "substrateMeetingAlert",
    exposeBridge(
      meetingAlertIPC.channel,
      meetingAlertIPC.methods,
      ipcRenderer.invoke.bind(ipcRenderer),
    ),
  );
  const settings: DesktopSettingsAPI = exposeBridge(
    desktopSettingsChannel,
    settingsIPC.methods,
    ipcRenderer.invoke.bind(ipcRenderer),
  );
  contextBridge.exposeInMainWorld("substrateDesktopSettings", settings);
  const updates: updatesIPC.DesktopUpdatesAPI = {
    ...exposeBridge(updatesIPC.channel, updatesIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, value: updatesIPC.DesktopUpdateStatus) =>
        callback(value);
      ipcRenderer.on(updatesIPC.statusChannel, listener);
      return () => ipcRenderer.removeListener(updatesIPC.statusChannel, listener);
    },
  };
  contextBridge.exposeInMainWorld("substrateUpdates", updates);
  const api: harnessIPC.HarnessAPI = {
    ...exposeBridge(harnessIPC.channel, harnessIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onAuthChange: (callback) => {
      const listener = (_event: Electron.IpcRendererEvent, change: harnessIPC.HarnessAuthChange) =>
        callback(change);
      ipcRenderer.on(harnessIPC.authChangeChannel, listener);
      return () => ipcRenderer.removeListener(harnessIPC.authChangeChannel, listener);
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
    ...exposeBridge(agentWorkChannel, agentWorkIPC.methods, ipcRenderer.invoke.bind(ipcRenderer)),
    onChange: (callback: (change: AgentWorkChange) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, value: AgentWorkChange) =>
        callback(value);
      ipcRenderer.on(agentWorkChangeChannel, listener);
      return () => ipcRenderer.removeListener(agentWorkChangeChannel, listener);
    },
  });
}
