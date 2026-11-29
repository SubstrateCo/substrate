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
