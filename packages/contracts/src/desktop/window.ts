import type { WindowMethods } from "./window-ipc.ts";
export { channel as windowChannel } from "./window-ipc.ts";
export const fullscreenChannel = "substrate:fullscreen";
export { channel as desktopSettingsChannel } from "./settings-ipc.ts";
export type { DesktopSettingsAPI } from "./settings-ipc.ts";

export interface DesktopWindowAPI extends WindowMethods {
  platform: string;
  production: boolean;
  onFullscreenChange(callback: (fullscreen: boolean) => void): () => void;
}
