import type { createMcpConnectionService } from "./connection-service.ts";

type Connections = ReturnType<typeof createMcpConnectionService>;
/** Keep the loopback listener in the daemon, but return the URL to the requesting client. */
export function oauthChallenges() {
  const entries = new Map<
    string,
    {
      organizationId: string;
      id: string;
      service: Connections;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const waiting = new Map<string, (url: string) => void>();
  return {
    openBrowser: (organizationId: string, url: string) => waiting.get(organizationId)?.(url),
    async start(organizationId: string, id: string, service: Connections) {
      if (waiting.has(organizationId)) throw new Error("A sign-in is already starting.");
      const challengeId = crypto.randomUUID();
      const deferred = Promise.withResolvers<string>();
      waiting.set(organizationId, deferred.resolve);
      const task = service.signIn({ id });
      const timer = setTimeout(() => {
        entries.delete(challengeId);
        waiting.delete(organizationId);
        deferred.reject(new Error("OAuth challenge expired."));
        void service.cancelSignIn({ id });
      }, 5 * 60_000);
      timer.unref();
      entries.set(challengeId, { organizationId, id, service, timer });
      void task.catch(deferred.reject).finally(() => {
        clearTimeout(timer);
        entries.delete(challengeId);
        waiting.delete(organizationId);
      });
      const authUrl = await deferred.promise;
      waiting.delete(organizationId);
      return { challengeId, authUrl, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() };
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
