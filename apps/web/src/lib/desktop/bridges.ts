import type { DesktopAttentionAPI } from "@substrate/contracts/desktop/attention-ipc";
import type { DesktopCompatibilityAPI } from "@substrate/contracts/desktop/compatibility-ipc";
import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";
import type { LocalDeviceAPI } from "@substrate/contracts/desktop/local-device-ipc";
import type { ScreenNotificationsBridge } from "@substrate/contracts/desktop/screen-notifications-ipc";
import type { DesktopSettingsAPI } from "@substrate/contracts/desktop/settings-ipc";
import type { DesktopUpdatesAPI } from "@substrate/contracts/desktop/updates-ipc";
import type { DesktopWindowAPI } from "@substrate/contracts/desktop/window-ipc";
import type { WorkspaceCacheAPI } from "@substrate/contracts/desktop/workspace-cache-ipc";
import type { RealtimeAPI } from "@substrate/contracts/realtime";

import type { ExposedBridges, ElectronClientOptions } from "@better-auth/electron/client";

declare global {
  interface Window extends Partial<ExposedBridges<ElectronClientOptions>> {
    readonly substrateAttention?: DesktopAttentionAPI;
    readonly substrateCompatibility?: DesktopCompatibilityAPI;
    readonly substrateDictation?: DictationAPI;
    readonly substrateLocalDevice?: LocalDeviceAPI;
    readonly substrateWindow?: DesktopWindowAPI;
    readonly substrateDesktopSettings?: DesktopSettingsAPI;
    readonly substrateWorkspaceCache?: WorkspaceCacheAPI;
    readonly substrateRealtime?: RealtimeAPI;
    readonly substrateUpdates?: DesktopUpdatesAPI;
    readonly substrateScreenNotifications?: ScreenNotificationsBridge;
  }
}

export const localDeviceBridge = () =>
  "window" in globalThis ? window.substrateLocalDevice : undefined;
export const attentionBridge = () => window.substrateAttention;
export const compatibilityBridge = () => window.substrateCompatibility;
export const dictationBridge = () => window.substrateDictation;
export const windowBridge = () => window.substrateWindow;
export const desktopSettingsBridge = () => window.substrateDesktopSettings;
export const workspaceCacheBridge = () =>
  "window" in globalThis ? window.substrateWorkspaceCache : undefined;
export const realtimeBridge = () => window.substrateRealtime;
export const updatesBridge = () => window.substrateUpdates;
export const screenNotificationsBridge = () => window.substrateScreenNotifications;
export const desktopPlatform = () => windowBridge()?.platform;
export const isDesktop = () => Boolean(window.requestAuth);
