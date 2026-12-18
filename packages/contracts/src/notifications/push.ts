import { notificationKinds } from "./alerts.ts";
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

export const pushKind = z.enum([...notificationKinds, "agent"]);
export const visiblePushInput = z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict();

/** What the service worker receives and shows. */
export const pushPayload = z.object({
  id: z.uuid().optional(),
  kind: pushKind.optional(),
  title: z.string().max(500),
  body: z.string().max(2000),
  url: z.string().max(4096),
  tag: z.string().max(200),
});
export type PushPayload = z.output<typeof pushPayload>;
export const trackedPush = pushPayload.required({ id: true, kind: true });
export type TrackedPush = z.output<typeof trackedPush>;

export type AlertCounts = Partial<Record<z.output<typeof pushKind>, number>>;

/** Only the latest, already privacy-filtered preview contributes text. */
export function alertSummary(counts: AlertCounts, latest: Pick<PushPayload, "title" | "body">) {
  const labels = {
    agent: ["agent request", "agent requests"],
    mention: ["mention", "mentions"],
    assignment: ["assignment", "assignments"],
    reply: ["reply", "replies"],
    message: ["message", "messages"],
    reaction: ["reaction", "reactions"],
    update: ["update", "updates"],
    access_granted: ["access change", "access changes"],
    access_changed: ["access change", "access changes"],
    access_removed: ["access change", "access changes"],
    access_requested: ["access request", "access requests"],
    access_denied: ["access decision", "access decisions"],
  } as const;
  const parts = [];
  for (const kind of pushKind.options) {
    const count = counts[kind];
    if (count) parts.push(`${count} ${labels[kind][count === 1 ? 0 : 1]}`);
  }
  return {
    title: parts.join(" · "),
    body: latest.body ? `${latest.title}: ${latest.body}` : latest.title,
  };
}
