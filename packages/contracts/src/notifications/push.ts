import { z } from "zod";

/**
 * The push services that browsers use. The server sends requests only to these hosts, so a
 * client cannot make the server call an address of its choice.
 */
const pushHosts = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];

export function isPushEndpoint(endpoint: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    !url.username &&
    !url.password &&
    pushHosts.some((host) => host.test(url.hostname))
  );
}

const base64url = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/);

/** The browser's `PushSubscription.toJSON()`, without the fields the server ignores. */
export const pushSubscriptionInput = z.object({
  endpoint: z.string().max(2048).refine(isPushEndpoint, "Unsupported push service."),
  keys: z.object({ p256dh: base64url(200), auth: base64url(100) }),
});
export type PushSubscriptionInput = z.output<typeof pushSubscriptionInput>;

export const pushUnsubscribeInput = z.object({ endpoint: z.string().min(1).max(2048) });

/** What the service worker receives and shows. */
export const pushPayload = z.object({
  title: z.string().max(500),
  body: z.string().max(2000),
  url: z.string().max(4096),
  tag: z.string().max(200),
});
export type PushPayload = z.output<typeof pushPayload>;

/** The services that deliver to the native app. Each device row names one. */
export const nativePushProviders = ["expo"] as const;
export type NativePushProvider = (typeof nativePushProviders)[number];

export const nativePushPlatforms = ["ios", "android"] as const;
export type NativePushPlatform = (typeof nativePushPlatforms)[number];

/** A token from `getExpoPushTokenAsync`, such as `ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]`. */
export const expoPushToken = z
  .string()
  .max(256)
  .regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,200}\]$/, "Unsupported push token.");

/** The native app's push token, saved for the signed-in session. */
export const nativePushDeviceInput = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("expo"),
    token: expoPushToken,
    platform: z.enum(nativePushPlatforms),
  }),
]);
export type NativePushDeviceInput = z.output<typeof nativePushDeviceInput>;

export const nativePushUnregisterInput = z.object({
  provider: z.enum(nativePushProviders),
  token: z.string().min(1).max(256),
});
export type NativePushUnregisterInput = z.output<typeof nativePushUnregisterInput>;

/**
 * The Android notification channel the server sends to. The app creates it before it registers a
 * token: Android does not show a notification for a channel the app has not created.
 */
export const nativePushChannelId = "alerts";

/**
 * The `data` of a native notification. `url` is the web link that the web push opens, `tag`
 * names the conversation or item, and `badge` is the account's attention count when it was sent.
 * iOS sets the icon badge from the notification itself; Android apps read `badge` from here.
 */
export const nativePushData = z.object({
  url: z.string().max(4096),
  tag: z.string().max(200),
  badge: z.number().int().min(0),
});
export type NativePushData = z.output<typeof nativePushData>;
