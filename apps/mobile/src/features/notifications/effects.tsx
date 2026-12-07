import { useEffect, useRef } from "react";
import { Platform } from "react-native";

import { notificationBadge, notificationRoute, type NotificationData } from "./push-state";
import { authClient } from "@/api/auth-client";
import { asHref } from "@/features/workspace/routes";
import { useWorkspaceBadges } from "@/features/workspace/use-workspace-badges";
import {
  clearHandledResponse,
  lastResponse,
  onNotificationReceived,
  onNotificationResponse,
  onPushTokenChange,
  setAppBadge,
  showAlertsUnless,
} from "@/lib/notifications/alerts";
import { ensureAlertChannel, syncPush } from "@/lib/notifications/push";
import { router, usePathname, useRootNavigationState } from "expo-router";

const webOrigin = process.env.EXPO_PUBLIC_WEB_URL;

/** The icon badge follows the account's attention count while the app runs. */
function BadgeSync({ userId, organizationId }: { userId: string; organizationId: string }) {
  const { total } = useWorkspaceBadges({ userId, organizationId });
  useEffect(() => {
    void setAppBadge(total);
  }, [total]);
  return null;
}

/**
 * Notifications for the signed-in account: keeps this device's push token saved for the session
 * (and after the token rotates), opens what a tapped notification links to, and keeps the icon
 * badge current. A notification that arrives while the app is open shows as a banner, unless the
 * person already looks at the route it opens.
 */
export function NotificationEffects({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string | null;
}) {
  const sessionId = authClient.useSession().data?.session.id;
  const pathname = usePathname();
  const ready = !!useRootNavigationState().key;
  const current = useRef(pathname);
  useEffect(() => {
    current.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (Platform.OS === "web") return;
    void ensureAlertChannel().catch(() => {});
    showAlertsUnless((data) => {
      const route = notificationRoute(data, webOrigin);
      return !!route && route.split("?")[0] === current.current;
    });
    const received = onNotificationReceived((data) => {
      const badge = notificationBadge(data);
      if (badge !== null) void setAppBadge(badge);
    });
    return () => received.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS === "web" || !sessionId) return;
    const sync = () => void syncPush(userId, sessionId).catch(() => {});
    sync();
    const rotated = onPushTokenChange(sync);
    return () => rotated.remove();
  }, [userId, sessionId]);

  useEffect(() => {
    if (Platform.OS === "web" || !ready) return;
    const open = (identifier: string, data: NotificationData) => {
      if (!clearHandledResponse(identifier)) return;
      const route = notificationRoute(data, webOrigin);
      if (route) router.push(asHref(route));
    };
    // A notification that opened the app from closed, then every later tap.
    let active = true;
    void lastResponse()
      .then((launch) => {
        if (active && launch) open(launch.identifier, launch.data);
      })
      .catch(() => {});
    const tapped = onNotificationResponse(open);
    return () => {
      active = false;
      tapped.remove();
    };
  }, [ready]);

  return organizationId ? <BadgeSync userId={userId} organizationId={organizationId} /> : null;
}
