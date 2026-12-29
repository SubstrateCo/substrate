import { readResult } from "@substrate/contracts/http-result";
import {
  pushSubscriptionInput,
  type PushSubscriptionInput,
} from "@substrate/contracts/notifications/push";

import { applicationServerKey, pushState, type PushState } from "./support";
import { api } from "@/api/client";
import { compatibility } from "@/api/compatibility/client";
import { getClientEnvironment } from "@/lib/browser/client-environment";

const savePushSubscription = (subscription: PushSubscriptionInput, signal?: AbortSignal) =>
  readResult(
    api.notifications.push.subscription.$put({ json: subscription }, { init: { signal } }),
  );

const compatibilityBlocked = () => compatibility.getSnapshot().status === "incompatible";

/** The account that turned push on in this browser. Another account must turn it on itself. */
const ownerKey = "substrate:push-owner";

async function registration() {
  if (!("serviceWorker" in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

/** Safari on iPhone and iPad has no push manager until the app is on the Home Screen. */
function pushManager(worker: ServiceWorkerRegistration | null) {
  return worker && "PushManager" in window ? worker.pushManager : null;
}

const permission = () => ("Notification" in window ? Notification.permission : null);

export async function readPushState(userId: string, publicKey: string | null): Promise<PushState> {
  const worker = await registration();
  const manager = pushManager(worker);
  const subscription = await manager?.getSubscription();
  const environment = getClientEnvironment();
  return pushState({
    configured: publicKey !== null,
    serviceWorker: worker !== null,
    pushManager: manager !== null,
    permission: permission(),
    appleMobile: environment.appleMobile,
    standalone: environment.displayMode !== "browser",
    subscribed: Boolean(subscription) && localStorage.getItem(ownerKey) === userId,
  });
}

/** Asks for permission, then subscribes this browser for the account. Call it from a click. */
export async function enablePush(userId: string, publicKey: string) {
  if (compatibilityBlocked()) return;
  if ((await Notification.requestPermission()) !== "granted") return;
  if (compatibilityBlocked()) return;
  const manager = pushManager(await registration());
  if (!manager) throw new Error("This browser cannot subscribe to push.");
  if (compatibilityBlocked()) return;
  const subscription =
    (await manager.getSubscription()) ??
    (await manager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey(publicKey),
    }));
  await savePushSubscription(pushSubscriptionInput.parse(subscription.toJSON()));
  localStorage.setItem(ownerKey, userId);
}

export async function disablePush() {
  if (compatibilityBlocked()) return;
  const worker = await registration();
  for (const notification of (await worker?.getNotifications().catch(() => [])) ?? [])
    notification.close();
  localStorage.removeItem(ownerKey);
  localStorage.removeItem(savedKey);
  const subscription = await pushManager(worker)?.getSubscription();
  if (!subscription || compatibilityBlocked()) return;
  const { endpoint } = subscription;
  await subscription.unsubscribe();
  await readResult(api.notifications.push.subscription.$delete({ json: { endpoint } }));
}

/**
 * The session and subscription this browser last saved. The server keeps a subscription while the
 * session that saved it is live, so the same pair needs no second save.
 */
const savedKey = "substrate:push-saved";

/**
 * Saves this browser's subscription again for the account that turned it on, once per session
 * and subscription. A new session or a new subscription from the push service then still receives
 * alerts. A subscription that another account turned on is removed.
 */
export async function syncPush(
  userId: string,
  sessionId: string,
  {
    granted = () => permission() === "granted",
    subscription = async () => pushManager(await registration())?.getSubscription() ?? null,
    save = savePushSubscription,
    storage = localStorage,
    signal,
  }: {
    granted?: () => boolean;
    subscription?: () => Promise<Pick<PushSubscription, "toJSON" | "unsubscribe"> | null>;
    save?: typeof savePushSubscription;
    storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
    signal?: AbortSignal;
  } = {},
) {
  const stopped = () => signal?.aborted || compatibilityBlocked();
  if (stopped() || !granted()) return;
  const current = await subscription();
  if (!current || stopped()) return;
  if (storage.getItem(ownerKey) !== userId) {
    storage.removeItem(ownerKey);
    storage.removeItem(savedKey);
    await current.unsubscribe();
    return;
  }
  const input = pushSubscriptionInput.parse(current.toJSON());
  const saved = JSON.stringify([sessionId, input.endpoint, input.keys.p256dh, input.keys.auth]);
  if (storage.getItem(savedKey) === saved) return;
  await save(input, signal);
  if (!stopped() && storage.getItem(ownerKey) === userId) storage.setItem(savedKey, saved);
}
