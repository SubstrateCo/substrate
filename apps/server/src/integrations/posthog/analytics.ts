import type { AnalyticsEffect, AnalyticsEvent, MessageAnalyticsFact } from "@substrate/database";

import { tryBackgroundWork } from "../../shared/background-work-error";
import { createHash } from "node:crypto";
import { Effect, Exit, FiberSet, Scope } from "effect";
import type { PostHog } from "posthog-node";

type Client = Pick<PostHog, "capture" | "identify" | "groupIdentify">;
type UserProperties = { name?: string; email?: string; $set_once?: { created_at: string } };
const identityCacheSize = 10_000;

export function createAnalytics(
  client?: Client,
  resolveMessage?: (fact: MessageAnalyticsFact) => Promise<AnalyticsEvent | undefined>,
) {
  const users = new Set<string>();
  const scope = Scope.makeUnsafe();
  const pending = Effect.runSync(FiberSet.make<void, never>().pipe(Scope.provide(scope)));
  const run = Effect.runSync(FiberSet.runtime(pending)());

  function safely(send: () => void) {
    try {
      send();
    } catch {
      console.warn("PostHog analytics enqueue failed");
    }
  }

  function identifyUser(user: { id: string; name?: string; email?: string; createdAt?: Date }) {
    const hasProfile =
      user.name !== undefined || user.email !== undefined || user.createdAt !== undefined;
    if (!client || (users.has(user.id) && !hasProfile)) return;
    const properties: UserProperties = {};
    if (user.name !== undefined) properties.name = user.name;
    if (user.email !== undefined) properties.email = user.email;
    if (user.createdAt) properties.$set_once = { created_at: user.createdAt.toISOString() };
    safely(() => {
      client.identify({
        distinctId: user.id,
        properties: hasProfile ? properties : undefined,
      });
      users.add(user.id);
      if (users.size > identityCacheSize) users.delete(users.values().next().value!);
    });
  }

  function identifyOrganization(
    organization: {
      id: string;
      name: string;
      slug: string;
      createdAt: Date;
    },
    userId: string,
  ) {
    safely(() =>
      client?.groupIdentify({
        distinctId: userId,
        groupType: "organization",
        groupKey: organization.id,
        properties: {
          name: organization.name,
          slug: organization.slug,
          created_at: organization.createdAt.toISOString(),
        },
      }),
    );
  }

  function capture(event: AnalyticsEvent) {
    if (!client) return;
    identifyUser({ id: event.userId });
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
        run(
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            const resolved = yield* tryBackgroundWork(() => resolveMessage(event));
            if (resolved) capture(resolved);
          }).pipe(
            Effect.catch(() =>
              Effect.sync(() => console.warn("PostHog message analytics enrichment failed")),
            ),
          ),
        );
      }
    },
    drain() {
      return Effect.runPromise(
        FiberSet.awaitEmpty(pending).pipe(Effect.ensuring(Scope.close(scope, Exit.void))),
      );
    },
  };
}

export type Analytics = ReturnType<typeof createAnalytics>;
