import { handleBridge } from "@substrate/contracts/desktop/ipc";
import { channel, methods } from "@substrate/contracts/desktop/meeting-alert-ipc";
import { meetingRingStates } from "@substrate/contracts/meeting-rings";

import { trustedSender } from "../../shell/trusted-sender.ts";
import { createIncomingCallAlert } from "./incoming-call.ts";
import { ipcMain, Notification, type BrowserWindow } from "electron";
import { z } from "zod";

const inbox = z.object({
  success: z.literal(true),
  data: z.object({
    rings: z.array(
      z.object({
        id: z.uuid(),
        state: z.enum(meetingRingStates),
        expiresAt: z.iso.datetime(),
      }),
    ),
  }),
});

export function registerMeetingAlert(options: {
  rendererURL: string;
  backend: string;
  getWindow(): BrowserWindow | undefined;
  fetchAPI(url: string, init: RequestInit): Promise<Response>;
  organization(): Promise<string>;
}) {
  const alert = createIncomingCallAlert({
    async read(input) {
      if ((await options.organization()) !== input.organizationId) return null;
      const url = new URL("/api/v1/meetings/rings/inbox", options.backend);
      url.searchParams.set("organizationId", input.organizationId);
      const response = await options.fetchAPI(url.href, { method: "GET", redirect: "error" });
      if (!response.ok) return null;
      const ring = inbox
        .parse(await response.json())
        .data.rings.find((ring) => ring.id === input.ringId && ring.state === "pending");
      return ring ? { id: ring.id, expiresAt: Date.parse(ring.expiresAt) } : null;
    },
    show() {
      const window = options.getWindow();
      if (!window || window.isDestroyed()) return () => {};
      // The OS alert stays generic so private caller names do not appear on a locked screen.
      const notification = Notification.isSupported()
        ? new Notification({
            title: "Incoming call",
            body: "Open Substrate to review and join.",
            silent: true,
          })
        : null;
      notification?.on("click", () => {
        if (window.isDestroyed()) return;
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
      });
      notification?.show();
      window.flashFrame(true);
      const focused = () => {
        notification?.close();
        window.flashFrame(false);
      };
      window.once("focus", focused);
      return () => {
        window.removeListener("focus", focused);
        notification?.close();
        if (!window.isDestroyed()) window.flashFrame(false);
      };
    },
  });
  let detach: (() => void) | undefined;
  const dispatch = handleBridge(channel, methods, {
    async setIncoming(input) {
      detach?.();
      detach = undefined;
      const active = await alert.set(input);
      const window = options.getWindow();
      if (!active || !input) return;
      if (!window || window.isDestroyed()) return;
      const backgrounded = () => alert.notify();
      const navigated = (
        _event: Electron.Event,
        _url: string,
        isInPlace: boolean,
        isMainFrame: boolean,
      ) => {
        if (!isInPlace && isMainFrame) alert.clear();
      };
      window.on("blur", backgrounded);
      window.webContents.on("did-start-navigation", navigated);
      window.once("closed", alert.clear);
      detach = () => {
        window.removeListener("blur", backgrounded);
        window.webContents.removeListener("did-start-navigation", navigated);
        window.removeListener("closed", alert.clear);
      };
      if (!window.isFocused()) alert.notify();
    },
  });
  ipcMain.handle(channel, (event, method, value) => {
    if (!trustedSender(event, options.getWindow()?.webContents, options.rendererURL))
      throw new Error("Call alerts unavailable.");
    return dispatch(method, value);
  });
  return () => {
    detach?.();
    detach = undefined;
    alert.clear();
  };
}
