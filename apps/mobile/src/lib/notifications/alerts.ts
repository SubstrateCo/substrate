import { notificationData, type NotificationData } from "@/features/notifications/push-state";
import * as Notifications from "expo-notifications";

type Subscription = { remove: () => void };

/** A notification's data, checked against the push contract. Unknown fields drop away. */
function dataOf(notification: Notifications.Notification): NotificationData {
  const parsed = notificationData.safeParse(notification.request.content.data);
  return parsed.success ? parsed.data : {};
}

/**
 * How a notification that arrives while the app is open shows: as a banner with sound, unless
 * `viewing` says the person already looks at what it opens. The badge always updates.
 */
export function showAlertsUnless(viewing: (data: NotificationData) => boolean) {
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const shown = !viewing(dataOf(notification));
      return {
        shouldShowBanner: shown,
        shouldShowList: shown,
        shouldPlaySound: shown,
        shouldSetBadge: true,
      };
    },
  });
}

export function onNotificationReceived(listener: (data: NotificationData) => void): Subscription {
  return Notifications.addNotificationReceivedListener((notification) =>
    listener(dataOf(notification)),
  );
}

/** A tap on a notification's body. Other actions, such as a dismissal, do not open anything. */
export function onNotificationResponse(
  listener: (identifier: string, data: NotificationData) => void,
): Subscription {
  return Notifications.addNotificationResponseReceivedListener((response) => {
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
    listener(response.notification.request.identifier, dataOf(response.notification));
  });
}

/**
 * The tap that opened the app from closed, if any. On an Android cold start the synchronous
 * getter returned nothing on the emulator while this one returned the tap, so it stays async.
 */
export async function lastResponse() {
  // oxlint-disable-next-line typescript/no-deprecated -- The synchronous replacement misses the launch tap on Android cold start.
  const response = await Notifications.getLastNotificationResponseAsync();
  if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER)
    return null;
  return {
    identifier: response.notification.request.identifier,
    data: dataOf(response.notification),
  };
}

const handled = new Set<string>();

/** Whether a tap is new. It marks it handled, so a remount does not open it again. */
export function clearHandledResponse(identifier: string) {
  if (handled.has(identifier)) return false;
  handled.add(identifier);
  Notifications.clearLastNotificationResponse();
  return true;
}

export function onPushTokenChange(listener: () => void): Subscription {
  return Notifications.addPushTokenListener(listener);
}

/** The app icon's count. Launchers without badges ignore it. */
export async function setAppBadge(count: number) {
  await Notifications.setBadgeCountAsync(count).catch(() => false);
}
