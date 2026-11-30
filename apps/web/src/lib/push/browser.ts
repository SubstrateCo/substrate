import { pushSubscriptionInput } from "@substrate/contracts/notifications/push";

import { applicationServerKey, isAppleMobile, pushState, type PushState } from "./support";
import { deletePushSubscription, savePushSubscription } from "@/api/notifications/push";

/** The account that turned push on in this browser. Another account must turn it on itself. */
const ownerKey = "substrate:push-owner";

async function registration() {
  if (!("serviceWorker" in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

/** Safari on iPhone and iPad has no push manager until the app is on the Home Screen. */
async function pushManager() {
  const worker = await registration();
  return worker && "PushManager" in window ? worker.pushManager : null;
}

const permission = () => ("Notification" in window ? Notification.permission : null);

export async function readPushState(userId: string, publicKey: string | null): Promise<PushState> {
  const manager = await pushManager();
  const subscription = await manager?.getSubscription();
  return pushState({
    configured: publicKey !== null,
    serviceWorker: (await registration()) !== null,
    pushManager: manager !== null,
    permission: permission(),
    appleMobile: isAppleMobile(navigator),
    standalone: matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches,
    subscribed: Boolean(subscription) && localStorage.getItem(ownerKey) === userId,
  });
}

/** Asks for permission, then subscribes this browser for the account. Call it from a click. */
export async function enablePush(userId: string, publicKey: string) {
  if ((await Notification.requestPermission()) !== "granted") return;
  const manager = await pushManager();
  if (!manager) throw new Error("This browser cannot subscribe to push.");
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
  localStorage.removeItem(ownerKey);
  const subscription = await (await pushManager())?.getSubscription();
  if (!subscription) return;
  const { endpoint } = subscription;
  await subscription.unsubscribe();
  await deletePushSubscription(endpoint);
}

/**
 * Saves this browser's subscription again for the account that turned it on. A new session or a
 * new subscription from the push service then still receives alerts. A subscription that another
 * account turned on is removed.
 */
export async function syncPush(userId: string) {
  if (permission() !== "granted") return;
  const subscription = await (await pushManager())?.getSubscription();
  if (!subscription) return;
  if (localStorage.getItem(ownerKey) !== userId) {
    localStorage.removeItem(ownerKey);
    await subscription.unsubscribe();
    return;
  }
  await savePushSubscription(pushSubscriptionInput.parse(subscription.toJSON()));
}
