/// <reference lib="webworker" />
import { pushPayload } from "@substrate/contracts/notifications/push";

import { applyAppBadge, badgeCount } from "../lib/push/app-badge";
import { applicationServerKey } from "../lib/push/support";
import { clientsClaim } from "workbox-core";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { z } from "zod";

declare let self: ServiceWorkerGlobalScope;

// A new version takes over at once, so old app code never calls a changed API.
void self.skipWaiting();
clientsClaim();

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
// App pages load from the cache. Requests to the API and the desktop routes always use the
// network, and no API response is cached, so no workspace data stays after signing out.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/desktop\//],
  }),
);

/** Opens only this app's pages. Anything else opens the notification feed. */
function appURL(url: string) {
  const target = URL.parse(url, self.location.origin);
  return target?.origin === self.location.origin
    ? target.href
    : new URL("/notifications", self.location.origin).href;
}

self.addEventListener("push", (event) => {
  const parsed = pushPayload.safeParse(event.data?.json());
  // Browsers require a visible notification for every push.
  const { title, body, url, tag } = parsed.success
    ? parsed.data
    : { title: "Substrate", body: "Open Substrate to see it.", url: "/notifications", tag: "feed" };
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body,
        tag,
        icon: "/pwa-192x192.png",
        badge: "/notification-badge.png",
        data: { url: appURL(url) },
      }),
      refreshAppBadge(),
    ]),
  );
});

/** Reads the account's attention count so the closed app's icon badge stays current. */
async function refreshAppBadge() {
  const response = await fetch("/api/v1/attention", { credentials: "same-origin" }).catch(
    () => null,
  );
  if (!response) return;
  const count = await badgeCount(response);
  if (count !== null) await applyAppBadge(count);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = appURL(String(event.notification.data?.url ?? "/notifications"));
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (!open) {
        await self.clients.openWindow(url);
        return;
      }
      await open.focus();
      await open.navigate(url);
    })(),
  );
});

const subscriptionPath = "/api/v1/notifications/push/subscription";
const send = (method: "PUT" | "DELETE", body: { endpoint: string } | PushSubscriptionJSON) =>
  fetch(subscriptionPath, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const pushConfig = z.object({
  success: z.literal(true),
  data: z.object({ publicKey: z.string().nullable() }),
});

// The push service replaced the subscription. Save the new one for the signed-in account.
self.addEventListener("pushsubscriptionchange", (event: Event) => {
  // SAFETY: browsers fire this event as a PushSubscriptionChangeEvent, which the TypeScript
  // library does not declare. Both subscriptions are optional in the specification.
  const change = event as ExtendableEvent & {
    oldSubscription?: PushSubscription | null;
    newSubscription?: PushSubscription | null;
  };
  change.waitUntil(
    (async () => {
      const old = change.oldSubscription;
      if (old) await send("DELETE", { endpoint: old.endpoint }).catch(() => {});
      const response = await fetch("/api/v1/notifications/push/config", {
        credentials: "same-origin",
      });
      const config = pushConfig.safeParse(await response.json().catch(() => null));
      const publicKey = config.success ? config.data.data.publicKey : null;
      if (!publicKey) return;
      const next =
        change.newSubscription ??
        (await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(publicKey),
        }));
      await send("PUT", next.toJSON());
    })(),
  );
});
