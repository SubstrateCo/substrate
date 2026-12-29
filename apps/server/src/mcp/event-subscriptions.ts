import { eventSubscriptionLimits } from "@substrate/contracts/external-assistants";
import {
  eventSubscriptionSlot,
  subscribeEvents,
  unsubscribeEvents,
  type ExternalAssistantIdentity,
} from "@substrate/database/external-assistants";
import type { Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../shared/committed";
import type { SecretBox } from "../shared/secret-box";
import {
  verifyCallback,
  type CallbackFailure,
  type PostWake,
} from "../v1/external-assistants/wake/challenge";
import { eventSubscriptionId, signingKey } from "../v1/external-assistants/wake/standard-webhooks";
import { resolvePublicUrl } from "../v1/links/public-url";

export type SubscribeResult =
  | { refused: undefined; id: string; refreshBefore: string }
  | { refused: "invalid"; message: string }
  | { refused: "limit"; message: string; max: number }
  | { refused: "callback"; message: string; reason: CallbackFailure };

function grantedTtlMs(requested: number | null | undefined) {
  const { minTtlMs, maxTtlMs } = eventSubscriptionLimits;
  // Omitted: the default. null asks for no expiry, which is not granted: a day, like the default.
  if (requested === undefined || requested === null) return maxTtlMs;
  return Math.min(Math.max(requested, minTtlMs), maxTtlMs);
}

function limitReached(): SubscribeResult {
  const max = eventSubscriptionLimits.perAssistant;
  return {
    refused: "limit",
    max,
    message: `This assistant has ${max} event subscriptions already. Unsubscribe one first.`,
  };
}

/** Why a callback URL cannot be used; null when it is a public HTTPS URL. */
async function unusableCallback(url: string, isPublic: (url: string) => Promise<boolean>) {
  const parsed = URL.parse(url);
  if (!parsed || parsed.protocol !== "https:" || url.length > 2048)
    return "delivery.url must be an https:// URL of at most 2048 characters.";
  if (parsed.username || parsed.password || parsed.hash)
    return "delivery.url must not hold credentials or a fragment.";
  if (!(await isPublic(url))) return "delivery.url must lead to a public server.";
  return null;
}

/**
 * The assistant's MCP event subscriptions. A subscribe checks the input, verifies a new callback
 * with a signed challenge (an outbound call of at most 5 s, outside any transaction), seals the
 * secret, then writes the channel in one transaction. Neither the URL nor the secret is logged or
 * returned.
 */
export function createEventSubscriptions(deps: {
  db: Database;
  publish: CommittedPublisher;
  box: SecretBox;
  post: PostWake;
  /** Whether every address of the URL's host is public. Tests replace the DNS answer. */
  isPublic?: (url: string) => Promise<boolean>;
  now?: () => number;
}) {
  const isPublic = deps.isPublic ?? (async (url: string) => !!(await resolvePublicUrl(url)));
  const now = deps.now ?? Date.now;
  return {
    async subscribe(
      assistant: ExternalAssistantIdentity,
      input: { url: string; secret: string; ttlMs: number | null | undefined },
    ): Promise<SubscribeResult> {
      const stale = {
        refused: "invalid",
        message: "Connection or subscription changed. Retry.",
      } as const;
      if (!assistant.credential) return stale;
      if (!signingKey(input.secret))
        return {
          refused: "invalid",
          message: "delivery.secret must be whsec_ followed by the base64 of 24 to 64 bytes.",
        };
      const unusable = await unusableCallback(input.url, isPublic);
      if (unusable) return { refused: "invalid", message: unusable };
      const id = eventSubscriptionId(assistant.assistantId, input.url);
      const slot = await eventSubscriptionSlot(deps.db, assistant.assistantId, input.url);
      if (slot === "full") return limitReached();
      // A renewal of a live subscription was verified when it was made: verification is kept
      // per (assistant, URL), so refreshes send no challenge.
      if (slot === "new") {
        const failure = await verifyCallback(deps.post, {
          url: input.url,
          secret: input.secret,
          subscriptionId: id,
        });
        if (failure)
          return {
            refused: "callback",
            reason: failure,
            message: "The callback did not answer the verification challenge.",
          };
      }
      const expiresAt = new Date(now() + grantedTtlMs(input.ttlMs));
      const result = await deps.publish(
        await subscribeEvents(deps.db, {
          slot,
          credential: assistant.credential,
          assistantId: assistant.assistantId,
          userId: assistant.userId,
          url: input.url,
          secretCiphertext: await deps.box.seal(input.secret),
          expiresAt,
        }),
      );
      if (result.refused === "limit") return limitReached();
      if (result.refused === "stale") return stale;
      return { refused: undefined, id, refreshBefore: expiresAt.toISOString() };
    },
    async unsubscribe(assistant: ExternalAssistantIdentity, url: string) {
      if (!assistant.credential) return;
      await deps.publish(
        await unsubscribeEvents(deps.db, {
          credential: assistant.credential,
          assistantId: assistant.assistantId,
          userId: assistant.userId,
          url,
        }),
      );
    },
  };
}

export type EventSubscriptions = ReturnType<typeof createEventSubscriptions>;
