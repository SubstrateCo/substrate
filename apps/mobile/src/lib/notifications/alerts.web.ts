import type { NotificationData } from "@/features/notifications/push-state";

/** The Expo web preview has no system notifications; these do nothing there. */
type Subscription = { remove: () => void };
const none: Subscription = { remove: () => {} };

export function showAlertsUnless(_viewing: (data: NotificationData) => boolean) {}

export function onNotificationReceived(_listener: (data: NotificationData) => void): Subscription {
  return none;
}

export function onNotificationResponse(
  _listener: (identifier: string, data: NotificationData) => void,
): Subscription {
  return none;
}

export async function lastResponse(): Promise<{
  identifier: string;
  data: NotificationData;
} | null> {
  return null;
}

export function clearHandledResponse(_identifier: string) {
  return false;
}

export function onPushTokenChange(_listener: () => void): Subscription {
  return none;
}

export async function setAppBadge(_count: number) {}
