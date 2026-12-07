import { nativePushChannelId } from "@substrate/contracts/notifications/push";
import { themes } from "@substrate/design-tokens";

import { Linking, Platform } from "react-native";

import { savedKey, type PushEnvironment } from "@/features/notifications/push-state";
import { notificationRequests } from "@/features/notifications/requests";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { z } from "zod";

/** The account that turned push on here. Another account must turn it on itself. */
const ownerKey = "substrate.push-owner";
/** The Expo token this device last registered. */
const tokenKey = "substrate.push-token";
/** The session and token last saved, so one session saves its token once. */
const savedSessionKey = "substrate.push-saved";

const easProject = z.object({ eas: z.object({ projectId: z.string().min(1) }) });

/** The EAS project id that Expo push tokens need; null until the build has one. */
function projectId(): string | null {
  const configured = easProject.safeParse(Constants.expoConfig?.extra);
  if (configured.success) return configured.data.eas.projectId;
  return Constants.easConfig?.projectId || null;
}

/** The brand primary, as the "#rrggbb" an Android channel's light takes. */
function brandLight() {
  const channels = themes.light.primary.match(/\d+/g)?.slice(0, 3) ?? [];
  return `#${channels.map((value) => Number(value).toString(16).padStart(2, "0")).join("")}`;
}

/** Android shows nothing for a channel the app has not created, so create it before a token. */
export async function ensureAlertChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(nativePushChannelId, {
    name: "Alerts",
    // HIGH shows a heads-up banner. The channel plays the system's default sound.
    importance: Notifications.AndroidImportance.HIGH,
    lightColor: brandLight(),
  });
}

async function permission(): Promise<PushEnvironment["permission"]> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return "granted";
  // Android 13 and iOS ask once more after a first refusal; only a final one blocks.
  return current.status === "denied" && !current.canAskAgain ? "denied" : "undetermined";
}

export async function readPushEnvironment(
  userId: string,
  serverSends: boolean,
): Promise<PushEnvironment> {
  return {
    serverSends,
    projectId: projectId(),
    // The iOS simulator gets no remote pushes; an Android emulator with Google Play does.
    canReceive: Device.isDevice || Platform.OS === "android",
    permission: await permission(),
    owned: (await SecureStore.getItemAsync(ownerKey)) === userId,
  };
}

async function expoToken() {
  const id = projectId();
  if (!id) throw new Error("Push notifications aren't set up for this app build.");
  await ensureAlertChannel();
  return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
}

async function save(token: string, sessionId: string) {
  const platform = Platform.OS === "ios" ? "ios" : "android";
  await notificationRequests.saveDevice({ provider: "expo", token, platform });
  await SecureStore.setItemAsync(tokenKey, token);
  await SecureStore.setItemAsync(savedSessionKey, savedKey(sessionId, token));
}

/** Asks for permission, then registers this device for the account. Call it from a tap. */
export async function enablePush(userId: string, sessionId: string) {
  await ensureAlertChannel();
  const asked = await Notifications.requestPermissionsAsync();
  if (!asked.granted) return;
  await save(await expoToken(), sessionId);
  await SecureStore.setItemAsync(ownerKey, userId);
}

/** Stops push on this device for the account. */
export async function disablePush() {
  await SecureStore.deleteItemAsync(ownerKey);
  await unregisterPush();
}

/**
 * Removes this device's token from the signed-in session, as on sign-out. The owner stays, so
 * the same account gets push again after it signs back in.
 */
export async function unregisterPush() {
  const token = await SecureStore.getItemAsync(tokenKey);
  await SecureStore.deleteItemAsync(savedSessionKey);
  if (token) await notificationRequests.removeDevice({ provider: "expo", token });
}

/**
 * Saves this device's token again for the account that turned push on, once per session and
 * token, as the web's `syncPush` does. A new session or a rotated token then still gets alerts.
 * A device that another account turned on forgets that account.
 */
export async function syncPush(userId: string, sessionId: string) {
  if ((await permission()) !== "granted" || !projectId()) return;
  const owner = await SecureStore.getItemAsync(ownerKey);
  if (!owner) return;
  if (owner !== userId) {
    await SecureStore.deleteItemAsync(ownerKey);
    await SecureStore.deleteItemAsync(savedSessionKey);
    return;
  }
  const token = await expoToken();
  if ((await SecureStore.getItemAsync(savedSessionKey)) === savedKey(sessionId, token)) return;
  await save(token, sessionId);
}

/** Opens this app's page in the system settings, where a blocked permission is allowed again. */
export function openPushSettings() {
  void Linking.openSettings();
}
