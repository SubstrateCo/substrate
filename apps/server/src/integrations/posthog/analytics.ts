import type { AnalyticsEffect, AnalyticsEvent, MessageAnalyticsFact } from "@substrate/database";

import { createHash } from "node:crypto";
import type { PostHog } from "posthog-node";

type Client = Pick<PostHog, "capture" | "identify" | "groupIdentify">;
const identityCacheSize = 10_000;

export function createAnalytics(
  client?: Client,
  resolveMessage?: (fact: MessageAnalyticsFact) => Promise<AnalyticsEvent | undefined>,
) {
  const users = new Set<string>();
  const organizations = new Set<string>();
  const pending = new Set<Promise<void>>();

  function once(cache: Set<string>, id: string, send: () => void) {
    if (!client || cache.has(id)) return;
    send();
    if (cache.size >= identityCacheSize) cache.delete(cache.values().next().value!);
    cache.add(id);
  }

  function safely(send: () => void) {
    try {
      send();
    } catch {
      // Analytics must not fail a committed mutation or leak event data in logs.
      console.warn("PostHog analytics enqueue failed");
    }
  }

  function identifyUser(user: { id: string; createdAt?: Date }) {
    safely(() =>
      once(users, user.id, () =>
        client!.identify({
          distinctId: user.id,
          properties: user.createdAt
            ? { $set_once: { created_at: user.createdAt.toISOString() } }
            : undefined,
        }),
      ),
    );
  }

  function identifyOrganization(organization: { id: string; createdAt?: Date }) {
    safely(() =>
      once(organizations, organization.id, () =>
        client!.groupIdentify({
          groupType: "organization",
          groupKey: organization.id,
          properties: organization.createdAt
            ? { created_at: organization.createdAt.toISOString() }
            : undefined,
        }),
      ),
    );
  }

  function capture(event: AnalyticsEvent) {
    if (!client) return;
    identifyUser({ id: event.userId });
    identifyOrganization({ id: event.organizationId });
    safely(() => {
      // Stable, RFC 4122-shaped IDs let PostHog deduplicate repeated delivery.
      const hex = createHash("sha256").update(`${event.event}:${event.id}`).digest("hex");
      const uuid = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      client.capture({
        distinctId: event.userId,
        event: event.event,
        timestamp: event.timestamp,
        uuid,
        groups: { organization: event.organizationId },
        properties: {
          ...event.properties,
          user_id: event.userId,
          organization_id: event.organizationId,
        },
      });
    });
  }

  return {
    identifyUser,
    identifyOrganization,
    track(events: AnalyticsEffect[]): void {
      if (!client) return;
      for (const event of events) {
        if (!("kind" in event)) {
          capture(event);
          continue;
        }
        if (!resolveMessage) continue;
        const task = Promise.resolve()
          .then(() => resolveMessage(event))
          .then((resolved) => {
            if (resolved) capture(resolved);
          })
          .catch(() => {
            console.warn("PostHog message analytics enrichment failed");
          });
        pending.add(task);
        void task.then(() => pending.delete(task));
      }
    },
    async drain() {
      await Promise.all(pending);
    },
  };
}

export type Analytics = ReturnType<typeof createAnalytics>;
