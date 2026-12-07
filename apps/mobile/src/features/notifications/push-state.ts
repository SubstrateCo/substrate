import { nativePushData } from "@substrate/contracts/notifications/push";

import { mobileRouteFromUrl } from "@/lib/record-links";
import type { z } from "zod";

/** Whether this device can get push alerts, and whether it gets them now. */
export type PushState = "unsupported" | "blocked" | "off" | "on";

export interface PushEnvironment {
  /** The server sends pushes to the native app. */
  serverSends: boolean;
  /** This build has the EAS project id that Expo push tokens need. */
  projectId: string | null;
  /** A real device, or an Android emulator, which can reach the push service. */
  canReceive: boolean;
  /** Notification permission: granted, denied, or not decided yet. */
  permission: "granted" | "denied" | "undetermined";
  /** The person turned push on for this account on this device. */
  owned: boolean;
}

export type PushStatus = { state: PushState; reason?: string };

/**
 * The device toggle's state, as the web's `pushState`. Push stays "unsupported", with the reason
 * shown under the toggle, until the build and the server can deliver it. A denied permission is
 * "blocked": only the system settings can allow it again.
 */
export function pushStatus(environment: PushEnvironment): PushStatus {
  if (!environment.serverSends)
    return { state: "unsupported", reason: "This server doesn't send push notifications." };
  if (!environment.projectId)
    return { state: "unsupported", reason: "Push notifications aren't set up for this app build." };
  if (!environment.canReceive)
    return { state: "unsupported", reason: "This device can't get push notifications." };
  if (environment.permission === "denied") return { state: "blocked" };
  return { state: environment.owned && environment.permission === "granted" ? "on" : "off" };
}

/** What the device last saved: the session and token. The same pair needs no second save. */
export function savedKey(sessionId: string, token: string) {
  return JSON.stringify([sessionId, token]);
}

/** A notification's `data`, as far as it follows the push contract. Local ones may carry less. */
export const notificationData = nativePushData.partial();
export type NotificationData = z.output<typeof notificationData>;

/**
 * The route a tapped notification opens: its web link mapped to the mobile route, or the Inbox
 * when mobile cannot open the link. The workspace gate asks before it switches workspaces.
 */
export function notificationRoute(data: NotificationData, trustedWebOrigin?: string) {
  if (data.url === undefined) return null;
  return mobileRouteFromUrl(data.url, trustedWebOrigin) ?? "/inbox";
}

/** The icon badge a notification carries, or null when it carries none. */
export function notificationBadge(data: NotificationData) {
  return data.badge ?? null;
}
