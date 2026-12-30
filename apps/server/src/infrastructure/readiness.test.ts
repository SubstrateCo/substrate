import { createDatabase, measureDatabaseWork } from "@substrate/database/trusted";

import { testDatabase } from "../../../../packages/database/src/testing/database/connection";
import { createTestDatabases } from "../../../../packages/database/src/testing/database/databases";
import { grantRepository } from "../../../../packages/database/src/testing/workspace-runtime";
import { createApp } from "../app";
import { appFixture } from "../test-support";
import { createReadinessProbe, databaseReadiness } from "./readiness";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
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

test("local owner databases can start and only readiness needs a database round trip", async () => {
  const ready = await Effect.runPromise(databaseReadiness(testDatabase, false));
  const app = createApp({ ...appFixture(), ready });
  const health = await measureDatabaseWork(async () => app.request("/health"));
  expect(health.statements).toBe(0);
  const probe = await measureDatabaseWork(async () => app.request("/ready"));
  expect(probe.result.status).toBe(200);
  expect(probe.statements).toBe(1);
});

test("production rejects owner credentials before startup without disclosing details", async () => {
  let started = false;
  const result = await Effect.runPromiseExit(
    databaseReadiness(testDatabase, true).pipe(
      Effect.tap(() => Effect.sync(() => (started = true))),
    ),
  );
  expect(started).toBe(false);
  if (Exit.isSuccess(result)) throw new Error("Expected startup to fail");
  const message = Cause.pretty(result.cause);
  expect(message).toContain("Database readiness check failed");
  expect(message).not.toContain("Workspace runtime");
});

test("production requires an activated workspace and a restricted login with intact grants", async () => {
  const databases = await createTestDatabases(1);
  const connectionString = databases.connections[0]!;
  const owner = createDatabase({ connectionString });
  const login = new URL(connectionString);
  login.username = `startup_${crypto.randomUUID().replaceAll("-", "")}`;
  login.password = crypto.randomUUID();
  const role = sql.identifier(login.username);
  const runtime = createDatabase({ connectionString: login.href });
  try {
    // PostgreSQL role DDL cannot bind parameters. Only the generated UUID is interpolated.
    await owner.db.execute(
      sql`CREATE ROLE ${role} LOGIN PASSWORD ${sql.raw(`'${login.password}'`)}`,
    );
    await grantRepository(owner.db, role);
    await owner.db.execute(
      sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`,
    );
    await owner.db.execute(sql`INSERT INTO public.organization (id, name, slug)
      VALUES ('startup', 'Startup', 'startup')`);
    const ready = await Effect.runPromise(databaseReadiness(runtime.db, true));
    const missingCollector = await Effect.runPromiseExit(
      databaseReadiness(runtime.db, true, "missing_analytics_role"),
    );
    expect(Exit.isFailure(missingCollector)).toBe(true);
    const probe = await measureDatabaseWork(ready);
    expect(probe.result).toBe(true);
    expect(probe.statements).toBe(1);
    const ownerStartup = await Effect.runPromiseExit(databaseReadiness(owner.db, true));
    expect(Exit.isFailure(ownerStartup)).toBe(true);
    await owner.db.execute(sql`REVOKE DELETE ON public.organization FROM ${role}`);
    const denied = await Effect.runPromiseExit(databaseReadiness(runtime.db, true));
    expect(Exit.isFailure(denied)).toBe(true);
    await owner.db.execute(sql`GRANT DELETE ON public.organization TO ${role}`);
    await owner.db.execute(
      sql`DELETE FROM public.workspace_schemas WHERE organization_id = 'startup'`,
    );
    const incomplete = await Effect.runPromiseExit(databaseReadiness(runtime.db, true));
    expect(Exit.isFailure(incomplete)).toBe(true);
  } finally {
    await Promise.all([owner.close(), runtime.close()]);
    await databases.close();
    await testDatabase.execute(sql`DROP ROLE IF EXISTS ${role}`);
  }
}, 60_000);

test("overlapping probes share one ping and later probes recheck connectivity", async () => {
  let pings = 0;
  const pending = Promise.withResolvers<void>();
  const ready = createReadinessProbe(async () => {
    pings++;
    if (pings === 1) await pending.promise;
    else await unavailable();
  });
  const probes = [ready(), ready()];
  pending.resolve();
  expect(await Promise.all(probes)).toEqual([true, true]);
  expect(pings).toBe(1);
  expect(await ready()).toBe(false);
});

test("a synchronous ping failure fails closed and allows a retry", async () => {
  let pings = 0;
  const ready = createReadinessProbe(() => {
    if (++pings === 1) throw new Error("database unavailable");
    return Promise.resolve();
  });

  const first = await ready();
  const retry = await ready();
  expect([first, retry]).toEqual([false, true]);
});

test("after timeout probes fail immediately until the database ping settles", async () => {
  const pending = Promise.withResolvers<void>();
  let pings = 0;
  const ready = createReadinessProbe(() => (++pings === 1 ? pending.promise : Promise.resolve()));

  expect(await ready()).toBe(false);
  expect(await Promise.race([ready(), Promise.resolve("still waiting")])).toBe(false);
  expect(pings).toBe(1);

  pending.resolve();
  await pending.promise;
  expect(await ready()).toBe(true);
  expect(pings).toBe(2);
});
