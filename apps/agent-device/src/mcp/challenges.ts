import type { createMcpConnectionService } from "./connection-service.ts";
import type { LoopbackCallback } from "./oauth.ts";

type Connections = ReturnType<typeof createMcpConnectionService>;
/** Own pending OAuth state in the daemon, with loopback or authenticated relay completion. */
export function oauthChallenges(managed?: {
  platformOrigin: string;
  deviceId: string;
  userId: string;
}) {
  const entries = new Map<
    string,
    {
      organizationId: string;
      id: string;
      service: Connections;
      timer: ReturnType<typeof setTimeout>;
      userId?: string;
      state?: string;
      resolve?(query: URLSearchParams): void;
      task: Promise<void>;
    }
  >();
  const waiting = new Map<string, (url: string) => void>();
  return {
    openBrowser: (organizationId: string, url: string) => {
      for (const entry of entries.values()) {
        if (entry.organizationId === organizationId && entry.resolve)
          entry.state = new URL(url).searchParams.get("state") ?? undefined;
      }
      waiting.get(organizationId)?.(url);
    },
    async start(
      organizationId: string,
      id: string,
      service: Connections,
      owner?: { userId: string; localCallback?: boolean },
    ) {
      if (managed && owner && managed.userId !== owner.userId)
        throw new Error("Sign-in owner mismatch.");
      if (waiting.has(organizationId)) throw new Error("A sign-in is already starting.");
      const challengeId = crypto.randomUUID();
      const deferred = Promise.withResolvers<string>();
      waiting.set(organizationId, deferred.resolve);
      const received = Promise.withResolvers<URLSearchParams>();
      const remote = managed && owner && !owner.localCallback;
      const listen = remote
        ? async (): Promise<LoopbackCallback> => {
            const url = new URL("/api/v1/devices/oauth/callback", managed.platformOrigin);
            url.searchParams.set("deviceId", managed.deviceId);
            url.searchParams.set("organizationId", organizationId);
            url.searchParams.set("challengeId", challengeId);
            return { redirectUri: url.href, received: received.promise, close() {} };
          }
        : undefined;
      const task = service.signIn({ id }, listen);
      const timer = setTimeout(() => {
        entries.delete(challengeId);
        waiting.delete(organizationId);
        deferred.reject(new Error("OAuth challenge expired."));
        void service.cancelSignIn({ id });
      }, 5 * 60_000);
      timer.unref();
      entries.set(challengeId, {
        organizationId,
        id,
        service,
        timer,
        task,
        userId: owner?.userId,
        resolve: remote ? received.resolve : undefined,
      });
      void task.catch(deferred.reject).finally(() => {
        clearTimeout(timer);
        entries.delete(challengeId);
        waiting.delete(organizationId);
      });
      const authUrl = await deferred.promise;
      waiting.delete(organizationId);
      return { challengeId, authUrl, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() };
    },
    async complete(
      organizationId: string,
      userId: string,
      input: { challengeId: string; code: string; state: string; iss?: string },
    ) {
      const entry = entries.get(input.challengeId);
      const wrongOwner = entry?.organizationId !== organizationId || entry.userId !== userId;
      const wrongState = !entry?.state || entry.state !== input.state;
      if (!entry?.resolve || wrongOwner || wrongState)
        throw new Error("Sign-in callback binding mismatch.");
      const finish = entry.resolve.bind(entry);
      entry.resolve = undefined;
      const query = new URLSearchParams({ code: input.code, state: input.state });
      if (input.iss) query.set("iss", input.iss);
      finish(query);
      await entry.task;
    },
    async cancel(organizationId: string, challengeId: string) {
      const entry = entries.get(challengeId);
      if (!entry || entry.organizationId !== organizationId) throw new Error("Sign-in not found.");
      clearTimeout(entry.timer);
      entries.delete(challengeId);
      await entry.service.cancelSignIn({ id: entry.id });
    },
    async close() {
      const current = [...entries.values()];
      entries.clear();
      waiting.clear();
      await Promise.all(
        current.map(async (entry) => {
          clearTimeout(entry.timer);
          await entry.service.cancelSignIn({ id: entry.id });
        }),
      );
    },
  };
}
