import { compatibilityPath, compatibilityPolicySchema } from "@substrate/contracts/compatibility";
/// <reference lib="webworker" />
import { trackedPush } from "@substrate/contracts/notifications/push";

import { applyAppBadge, badgeCount } from "../lib/push/app-badge";
import { applicationServerKey } from "../lib/push/support";
import { shareDrafts } from "../lib/sharing/browser-store";
import { createWorkerCompatibility } from "./compatibility";
import { createPushNotifications, readPush } from "./push-notifications";
import { rotateBuilds } from "./rotate-builds";
import { receiveShare, shareTargetPath } from "./share-target";
import { cacheNames, setCacheNameDetails } from "workbox-core";
import { createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { z } from "zod";

declare let self: ServiceWorkerGlobalScope;

// Keep old build assets for open tabs. Do not delete storage to recover compatibility.
setCacheNameDetails({ prefix: "substrate", suffix: __SUBSTRATE_BUILD__ });
const compatibility = createWorkerCompatibility(fetch, (policy) => {
  void self.clients.matchAll({ type: "window" }).then((windows) => {
    windows.forEach((client) => client.postMessage({ type: "CLIENT_INCOMPATIBLE", policy }));
  });
});
const apiFetch = compatibility.fetch;
self.addEventListener("message", (event) => {
  if (event.data?.type === "ROTATE_BUILDS" && event.data.build === __SUBSTRATE_BUILD__) {
    const source = event.source;
    if (source && "id" in source)
      event.waitUntil(
        rotateBuilds(caches, cacheNames.precache, async () => {
          const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
          return (
            tabs.length === 1 &&
            tabs[0]?.id === source.id &&
            !self.registration.installing &&
            !self.registration.waiting
          );
        }).catch(() => {
          // Storage may be unavailable. Retry on the next app launch.
        }),
      );
  }
  if (event.data?.type === "SKIP_WAITING") void self.skipWaiting();
  if (event.data?.type === "CLIENT_INCOMPATIBLE") {
    const policy = compatibilityPolicySchema.safeParse(event.data.policy);
    if (policy.success) compatibility.observe(policy.data);
  }
  if (event.data?.type === "COMPATIBILITY_CONFIRMED") {
    const policy = compatibilityPolicySchema.safeParse(event.data.policy);
    if (policy.success) compatibility.confirm(policy.data);
  }
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

precacheAndRoute(self.__WB_MANIFEST);
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname === shareTargetPath,
  ({ request }) => receiveShare(request, shareDrafts.capture),
  "POST",
);
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname === compatibilityPath,
  ({ request }) => fetch(request, { cache: "no-store" }),
);
// App pages load from the cache. Requests to the API and the desktop routes always use the
// network. Incoming shares use a separate, expiring cache that is cleared on browser sign-out.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/desktop\//],
  }),
);
// The active worker must still serve lazy chunks requested by an older, open renderer.
registerRoute(
  ({ url }) => url.origin === self.location.origin && url.pathname.startsWith("/assets/"),
  async ({ request }) => (await caches.match(request)) ?? fetch(request),
);

/** Opens only this app's pages. Anything else opens the notification feed. */
function appURL(url: string) {
  const target = URL.parse(url, self.location.origin);
  return target?.origin === self.location.origin
    ? target.href
    : new URL("/notifications", self.location.origin).href;
}

const showPushNotification = createPushNotifications(self.registration);
const visibleResponse = z.object({ success: z.literal(true), data: z.array(trackedPush) });

function syncTray() {
  return showPushNotification
    .sync(async (ids) => {
      const response = await apiFetch("/api/v1/notifications/push/visible", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
        signal: AbortSignal.timeout(4000),
      });
      if (response.status === 401) return [];
      if (!response.ok) return null;
      const { data } = visibleResponse.parse(await response.json());
      return data.map((item) => ({ ...item, url: appURL(item.url) }));
    })
    .catch(() => {});
}

self.addEventListener("message", (event) => {
  // The open app already refreshes its badge from the realtime attention query.
  if (event.data?.type === "SYNC_NOTIFICATIONS") event.waitUntil(syncTray());
});

self.addEventListener("push", (event) => {
  // Browsers require a visible notification for every push.
  const payload = readPush(event.data, appURL);
  event.waitUntil(Promise.all([showPushNotification(payload).then(syncTray), refreshAppBadge()]));
});

/** Reads the account's attention count so the closed app's icon badge stays current. */
async function refreshAppBadge() {
  const response = await apiFetch("/api/v1/attention", { credentials: "same-origin" }).catch(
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
  apiFetch(subscriptionPath, {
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
      if (compatibility.isBlocked()) return;
      if (old) {
        await send("DELETE", { endpoint: old.endpoint }).catch(() => {});
        if (compatibility.isBlocked()) return;
      }
      const response = await apiFetch("/api/v1/notifications/push/config", {
        credentials: "same-origin",
      });
      if (compatibility.isBlocked()) return;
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
