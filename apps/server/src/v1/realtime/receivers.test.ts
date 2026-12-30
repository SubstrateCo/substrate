import { realtimeKeys } from "@substrate/contracts/realtime";
import type { ReceiverIdentity } from "@substrate/database/realtime";

import { createRealtimeAuthenticator } from "../../auth/realtime/session";
import { createRealtimeHub } from "./hub";
import type { Transport } from "./hub";
import { createReceiverCoalescer, type ReceiverResolver } from "./receivers";
import { testReceiver } from "./test-support";
import { expect, test } from "bun:test";
import { Effect } from "effect";

const resolved = (identity: ReceiverIdentity) =>
  identity.userId.startsWith("denied")
    ? null
    : testReceiver({
        ...identity,
        actorId: identity.organizationId && `${identity.userId}-actor`,
      });

const runCoalesced = (
  resolveMany: Parameters<typeof createReceiverCoalescer>[0],
  run: (resolve: ReceiverResolver) => Promise<void>,
  maxBatch?: number,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const resolve = yield* createReceiverCoalescer(resolveMany, maxBatch);
      yield* Effect.promise(() => run(resolve));
    }).pipe(Effect.scoped),
  );

test("concurrent lookups share one batch and each receives its own result", async () => {
  const batches: ReceiverIdentity[][] = [];
  await runCoalesced(
    async (identities) => {
      batches.push(identities.map((identity) => ({ ...identity })));
      return identities.map(resolved);
    },
    async (resolve) => {
      const identities = [
        { userId: "a", organizationId: "org" },
        { userId: "denied", organizationId: "org" },
        { userId: "a", organizationId: null },
        { userId: "a", organizationId: "other" },
      ];
      expect(await Promise.all(identities.map(resolve))).toEqual(identities.map(resolved));
      expect(batches).toEqual([identities]);
      expect(await resolve(identities[0]!)).toEqual(resolved(identities[0]!));
      expect(batches).toHaveLength(2);
    },
  );
});

test("a failed or malformed batch rejects every lookup in it, and later batches recover", async () => {
  let mode: "fail" | "short" | "sparse" | "ok" = "fail";
  await runCoalesced(
    async (identities) => {
      if (mode === "fail") throw new Error("database unavailable");
      if (mode === "short") return identities.slice(1).map(resolved);
      if (mode === "sparse") {
        const results = identities.slice(0, -1).map(resolved);
        results.length = identities.length;
        return results;
      }
      return identities.map(resolved);
    },
    async (resolve) => {
      const identities = [
        { userId: "a", organizationId: "org" },
        { userId: "b", organizationId: "org" },
      ];
      for (const next of ["fail", "short", "sparse"] as const) {
        mode = next;
        const results = await Promise.allSettled(identities.map(resolve));
        expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
      }
      mode = "ok";
      expect(await Promise.all(identities.map(resolve))).toEqual(identities.map(resolved));
    },
  );
});

test("batches split at the size limit and run one query at a time", async () => {
  const sizes: number[] = [];
  let active = 0;
  let peak = 0;
  await runCoalesced(
    async (identities) => {
      sizes.push(identities.length);
      peak = Math.max(peak, ++active);
      await Bun.sleep(0);
      active--;
      return identities.map(resolved);
    },
    async (resolve) => {
      const identities = Array.from({ length: 7 }, (_, index) => ({
        userId: `user-${index}`,
        organizationId: "org",
      }));
      expect(await Promise.all(identities.map(resolve))).toEqual(identities.map(resolved));
      expect(sizes).toEqual([3, 3, 1]);
      expect(peak).toBe(1);
    },
    3,
  );
});

test("shutdown rejects active, queued and future lookups without starting another query", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const queries: string[] = [];
  const identity = { userId: "a", organizationId: "org" };
  const { resolve, pending } = await Effect.runPromise(
    Effect.gen(function* () {
      const resolve = yield* createReceiverCoalescer(async (identities) => {
        queries.push(identities[0]!.userId);
        started.resolve();
        await release.promise;
        return identities.map(resolved);
      }, 1);
      const pending = Promise.allSettled([
        resolve(identity),
        resolve({ ...identity, userId: "b" }),
      ]);
      yield* Effect.promise(() => started.promise);
      return { resolve, pending };
    }).pipe(Effect.scoped),
  );
  release.resolve();
  expect((await pending).map((result) => result.status)).toEqual(["rejected", "rejected"]);
  const [future] = await Promise.allSettled([resolve(identity)]);
  expect(future.status).toBe("rejected");
  expect(queries).toEqual(["a"]);
});

test("an organization hint rechecks every connection in one receiver batch and removes revoked ones", async () => {
  const revoked = new Set<string>();
  let failing = false;
  const batches: ReceiverIdentity[][] = [];
  await Effect.runPromise(
    Effect.gen(function* () {
      const resolve = yield* createReceiverCoalescer(async (identities) => {
        batches.push(identities);
        if (failing) throw new Error("database unavailable");
        return identities.map((identity) =>
          revoked.has(identity.userId) ? null : resolved(identity),
        );
      });
      yield* Effect.promise(async () => {
        const authenticate = createRealtimeAuthenticator(
          {
            getSession: async ({ headers }) => {
              const [userId, organizationId] = headers.get("cookie")!.split(":");
              if (!userId || !organizationId)
                throw new Error("Expected a receiver identity cookie.");
              return {
                user: { id: userId, emailVerified: true },
                session: {
                  activeOrganizationId: organizationId,
                  expiresAt: new Date(Date.now() + 60_000),
                },
              };
            },
          },
          resolve,
        );
        const hub = createRealtimeHub({
          authenticate,
          recipients: async () => () => true,
          reportFailure: () => {},
        });
        const users = ["a", "b", "c", "d"];
        const connections: { events: unknown[]; closed: number[] }[] = [];
        for (const userId of users) {
          const connection = await hub.reserve(new Headers({ cookie: `${userId}:org` }), "org");
          const events: unknown[] = [];
          const closed: number[] = [];
          const transport: Transport = {
            send: (data) => {
              events.push(JSON.parse(data));
              return data.length;
            },
            close: (code) => {
              closed.push(code);
            },
            terminate: () => {},
            ping: () => {},
            bufferedAmount: () => 0,
          };
          await hub.open(connection!, transport);
          connections.push({ events, closed });
        }
        batches.length = 0;
        revoked.add("b");
        await hub.publish({
          id: crypto.randomUUID(),
          audience: realtimeKeys.organization("org"),
          domain: "organization",
        });
        expect(batches).toHaveLength(1);
        expect(batches[0]!.map((identity) => identity.userId).sort()).toEqual(users);
        expect(connections.map(({ events }) => events.length)).toEqual([2, 1, 2, 2]);
        expect(connections[1]!.closed).toEqual([1008]);
        expect(hub.size).toBe(3);
        failing = true;
        await hub.publish({
          id: crypto.randomUUID(),
          audience: realtimeKeys.organization("org"),
          domain: "organization",
        });
        expect(hub.size).toBe(0);
        expect(connections.map(({ events }) => events.length)).toEqual([2, 1, 2, 2]);
        await hub.stop();
      });
    }).pipe(Effect.scoped),
  );
});
