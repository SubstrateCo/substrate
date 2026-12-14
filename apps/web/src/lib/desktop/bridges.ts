import type { AgentWorkAPI } from "@substrate/contracts/agent-work/desktop";
import type { DesktopAttentionAPI } from "@substrate/contracts/desktop/attention-ipc";
import type { DesktopCompatibilityAPI } from "@substrate/contracts/desktop/compatibility-ipc";
import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";
import type { ScreenNotificationsBridge } from "@substrate/contracts/desktop/screen-notifications-ipc";
import type { DesktopSettingsAPI } from "@substrate/contracts/desktop/settings-ipc";
import type { DesktopUpdatesAPI } from "@substrate/contracts/desktop/updates-ipc";
import type { DesktopWindowAPI } from "@substrate/contracts/desktop/window-ipc";
import type { WorkspaceCacheAPI } from "@substrate/contracts/desktop/workspace-cache-ipc";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";
import type { InterfacesAPI } from "@substrate/contracts/interfaces/ipc";
import type { RealtimeAPI } from "@substrate/contracts/realtime";

import type { ExposedBridges, ElectronClientOptions } from "@better-auth/electron/client";

declare global {
  interface Window extends Partial<ExposedBridges<ElectronClientOptions>> {
    readonly substrateAttention?: DesktopAttentionAPI;
    readonly substrateCompatibility?: DesktopCompatibilityAPI;
    readonly substrateDictation?: DictationAPI;
    readonly substrateHarness?: HarnessAPI;
    readonly substrateAgentWork?: AgentWorkAPI;
    readonly substrateWindow?: DesktopWindowAPI;
    readonly substrateDesktopSettings?: DesktopSettingsAPI;
    readonly substrateWorkspaceCache?: WorkspaceCacheAPI;
    readonly substrateRealtime?: RealtimeAPI;
    readonly substrateUpdates?: DesktopUpdatesAPI;
    readonly substrateScreenNotifications?: ScreenNotificationsBridge;
    readonly substrateInterfaces?: InterfacesAPI;
  }
}

export const harnessBridge = () => window.substrateHarness;
export const attentionBridge = () => window.substrateAttention;
export const compatibilityBridge = () => window.substrateCompatibility;
export const dictationBridge = () => window.substrateDictation;
export const agentWorkBridge = () => window.substrateAgentWork;
export const windowBridge = () => window.substrateWindow;
export const desktopSettingsBridge = () => window.substrateDesktopSettings;
export const workspaceCacheBridge = () =>
  "window" in globalThis ? window.substrateWorkspaceCache : undefined;
export const realtimeBridge = () => window.substrateRealtime;
export const updatesBridge = () => window.substrateUpdates;
export const screenNotificationsBridge = () => window.substrateScreenNotifications;
export const interfacesBridge = () => window.substrateInterfaces;
export const desktopPlatform = () => windowBridge()?.platform;
export const hasDesktopAuth = () => Boolean(window.requestAuth);

export async function withHarnessSession<T>(
  organizationId: string,
  fn: (bridge: HarnessAPI) => Promise<T>,
): Promise<T> {
  const bridge = harnessBridge();
  if (!bridge || !organizationId) throw new Error("Select a workspace in the desktop app.");
  const session = await bridge.synchronize();
  if (session.organizationId !== organizationId) throw new Error("Workspace changed.");
  return fn(bridge);
}
