import { googleLinkTicket } from "../integrations/google-link.ts";
import type { BridgeAPI } from "./ipc.ts";
import { z } from "zod";

export const googleLinkRequest = z.strictObject({ ticket: googleLinkTicket });
export type GoogleLinkRequest = z.infer<typeof googleLinkRequest>;

export const channel = "substrate:window";
export const fullscreenChannel = "substrate:fullscreen";
export const navigationChannel = "substrate:navigate";
export const navigationReadyChannel = "substrate:navigation-ready";
export const navigationReadySchema = z.boolean();
export const methods = {
  isFullscreen: { input: z.undefined(), output: z.boolean() },
  setTheme: { input: z.enum(["light", "dark", "system"]) },
  /**
   * Opens the API's Google link start page in the system browser. Main builds the URL from its
   * own API origin; the renderer sends only a single-use ticket.
   */
  openGoogleLink: { input: googleLinkRequest },
};
type WindowMethods = BridgeAPI<typeof methods>;
export type Theme = Parameters<WindowMethods["setTheme"]>[0];

export interface DesktopWindowAPI extends WindowMethods {
  platform: string;
  production: boolean;
  onFullscreenChange(callback: (fullscreen: boolean) => void): () => void;
  onNavigate(callback: (href: string) => void): () => void;
}
