import { measureDatabaseWork } from "@substrate/database/trusted";

import { testDatabase } from "../../../../packages/database/src/testing/database/connection";
import { createApp } from "../app";
import { appFixture } from "../test-support";
import { databaseReadiness, pingDatabase } from "./readiness";
import { expect, test } from "bun:test";
import { Cause, Effect, Exit } from "effect";

async function unavailable() {
  throw new Error("private database host and role");
}

test("liveness stays independent of readiness and failures disclose no database details", async () => {
  let available = false;
  let probes = 0;
  const app = createApp({
    ...appFixture(),
    ready: async () => {
      probes++;
      if (!available) throw new Error("private database host and role");
      return true;
    },
  });
  const live = await app.request("/health");
  expect(live.status).toBe(200);
  expect(await live.json()).toEqual({ status: "ok" });
  expect(probes).toBe(0);

  const down = await app.request("/ready");
  expect(down.status).toBe(503);
  expect(down.headers.get("Cache-Control")).toBe("no-store");
  expect(await down.json()).toEqual({ status: "unavailable" });
  available = true;
  const up = await app.request("/ready");
  expect(up.status).toBe(200);
  expect(up.headers.get("Cache-Control")).toBe("no-store");
  expect(await up.json()).toEqual({ status: "ok" });
});

test("a negative readiness result fails closed", async () => {
  const app = createApp({ ...appFixture(), ready: async () => false });
  expect((await app.request("/ready")).status).toBe(503);
});

test("readiness uses a live database round trip while liveness needs none", async () => {
  const ready = await Effect.runPromise(
    databaseReadiness({
      production: false,
      assertRuntime: unavailable,
      ping: () => pingDatabase(testDatabase),
    }),
  );
  const app = createApp({ ...appFixture(), ready });
  const health = await measureDatabaseWork(async () => app.request("/health"));
  expect(health.statements).toBe(0);
  const probe = await measureDatabaseWork(async () => app.request("/ready"));
  expect(probe.result.status).toBe(200);
  expect(probe.statements).toBe(1);
});

test("a failed production check stops startup without exposing the driver error", async () => {
  let started = false;
  const result = await Effect.runPromiseExit(
    databaseReadiness({
      production: true,
      assertRuntime: unavailable,
      ping: async () => {},
    }).pipe(Effect.tap(() => Effect.sync(() => (started = true)))),
  );
  expect(started).toBe(false);
  if (Exit.isSuccess(result)) throw new Error("Expected startup to fail");
  const message = Cause.pretty(result.cause);
  expect(message).toContain("Database readiness check failed");
  expect(message).not.toContain("private database");
});

test("production checks workspaces once and shares a live ping across overlapping probes", async () => {
  let checks = 0;
  let pings = 0;
  const pending = Promise.withResolvers<void>();
  const ready = await Effect.runPromise(
    databaseReadiness({
      production: true,
      assertRuntime: async () => {
        checks++;
      },
      ping: async () => {
        pings++;
        if (pings === 1) await pending.promise;
        else await unavailable();
      },
    }),
  );
  expect(checks).toBe(1);
  const probes = [ready(), ready()];
  pending.resolve();
  expect(await Promise.all(probes)).toEqual([true, true]);
  expect(pings).toBe(1);
  expect(await ready()).toBe(false);
  expect(checks).toBe(1);
});

test("disposable owner databases can start locally and still report connectivity failures", async () => {
  const ready = await Effect.runPromise(
    databaseReadiness({
      production: false,
      assertRuntime: unavailable,
      ping: unavailable,
    }),
  );
  expect(await ready()).toBe(false);
});
