import { environment } from "../../environment";
import { createQuotaStore, type QuotaScope } from "./quota-store";
import { RedisClient } from "bun";
import { expect, spyOn, test } from "bun:test";

const quotaScope = (): QuotaScope => ({
  userId: "owner",
  organizationId: "org",
  userAgentId: crypto.randomUUID(),
  deviceId: crypto.randomUUID(),
  harness: "claude",
});

test("quota reports order offset timestamps by instant and reject stale reports", async () => {
  const store = createQuotaStore({ prefix: `substrate:test:quota:${crypto.randomUUID()}` });
  const scope = quotaScope();
  const connectionId = crypto.randomUUID();
  try {
    await store.report(scope, {
      connectionId,
      receivedAt: "2026-12-14T13:00:00+02:00",
      snapshot: { pools: [{ poolId: "old", meters: [] }] },
    });
    expect(
      await store.report(scope, {
        connectionId,
        receivedAt: "2026-12-14T12:00:00Z",
        snapshot: { pools: [{ poolId: "new", meters: [] }] },
      }),
    ).toBe(true);
    expect(
      await store.report(scope, {
        connectionId,
        receivedAt: "2026-12-14T13:00:00+02:00",
        snapshot: { pools: [] },
      }),
    ).toBe(false);
    expect(await store.read([scope])).toEqual([
      {
        receivedAt: "2026-12-14T12:00:00.000Z",
        pools: [{ poolId: "new", meters: [] }],
      },
    ]);
  } finally {
    await store.report(scope, { connectionId, receivedAt: "2026-12-14T12:00:00Z", snapshot: null });
    await store.close();
  }
});

test("quota reports preserve fractional ordering and deduplicate equivalent instants", async () => {
  const store = createQuotaStore({ prefix: `substrate:test:quota:${crypto.randomUUID()}` });
  const scope = quotaScope();
  const connectionId = crypto.randomUUID();
  const snapshot = { pools: [{ poolId: "plan", meters: [] }] };
  try {
    await store.report(scope, { connectionId, snapshot, receivedAt: "2026-12-14T12:00:00.1Z" });
    expect(
      await store.report(scope, {
        connectionId,
        snapshot,
        receivedAt: "2026-12-14T07:00:00.100000-05:00",
      }),
    ).toBe(false);
    expect(
      await store.report(scope, {
        connectionId,
        snapshot,
        receivedAt: "2026-12-14T12:00:00.1001Z",
      }),
    ).toBe(true);
    expect(
      await store.report(scope, {
        connectionId,
        snapshot: { pools: [] },
        receivedAt: "2026-12-14T12:00:00.100000Z",
      }),
    ).toBe(false);
    expect(await store.read([scope])).toEqual([
      {
        ...snapshot,
        receivedAt: "2026-12-14T12:00:00.1001Z",
      },
    ]);
  } finally {
    await store.report(scope, { connectionId, receivedAt: "2026-12-14T12:00:00Z", snapshot: null });
    await store.close();
  }
});

test("one malformed quota entry cannot hide valid usage in other scopes", async () => {
  const prefix = `substrate:test:quota:${crypto.randomUUID()}`;
  const store = createQuotaStore({ prefix });
  const client = new RedisClient(environment.valkeyURL);
  const valid = quotaScope();
  const malformed = quotaScope();
  const invalid = quotaScope();
  const connectionId = crypto.randomUUID();
  const key = (scope: QuotaScope) =>
    `${prefix}:${scope.organizationId}:${scope.userId}:${scope.userAgentId}:${scope.deviceId}:${scope.harness}`;
  const receivedAt = "2026-12-14T12:00:00.000Z";
  try {
    await store.report(valid, {
      connectionId,
      receivedAt,
      snapshot: { pools: [{ poolId: "plan", meters: [] }] },
    });
    await client.send("SET", [key(malformed), "{broken"]);
    await client.send("SET", [key(invalid), JSON.stringify({ receivedAt, pools: "invalid" })]);
    expect(await store.read([malformed, valid, invalid, quotaScope()])).toEqual([
      null,
      { pools: [{ poolId: "plan", meters: [] }], receivedAt },
      null,
      null,
    ]);
  } finally {
    await client.send("DEL", [key(valid), key(malformed), key(invalid)]);
    client.close();
    await store.close();
  }
});

test("concurrent quota requests share a failed connection and the next request recovers", async () => {
  const store = createQuotaStore({ prefix: `substrate:test:quota:${crypto.randomUUID()}` });
  const scope = quotaScope();
  const report = {
    connectionId: crypto.randomUUID(),
    receivedAt: "2026-12-14T12:00:00Z",
    snapshot: null,
  };
  const outage = new Error("Connection failed");
  const connect = spyOn(RedisClient.prototype, "connect").mockRejectedValueOnce(outage);
  const close = spyOn(RedisClient.prototype, "close");
  try {
    const read = store.read([scope]);
    expect(await store.report(scope, report).catch((error: Error) => error)).toBe(outage);
    expect(await read).toEqual([null]);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(await store.report(scope, report)).toBe(false);
  } finally {
    await store.close();
    close.mockRestore();
    connect.mockRestore();
  }
});

test("closing the quota store prevents a pending connection from sending a report", async () => {
  const store = createQuotaStore();
  const pending = Promise.withResolvers<void>();
  const connect = spyOn(RedisClient.prototype, "connect").mockReturnValue(pending.promise);
  const send = spyOn(RedisClient.prototype, "send").mockResolvedValue(1);
  const close = spyOn(RedisClient.prototype, "close");
  try {
    const result = store.report(quotaScope(), {
      connectionId: crypto.randomUUID(),
      receivedAt: "2026-12-14T12:00:00Z",
      snapshot: null,
    });
    const settled = Promise.allSettled([result]);
    await store.close();
    pending.resolve();
    expect((await settled)[0].status).toBe("rejected");
    expect(await store.read([quotaScope()])).toEqual([null]);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    close.mockRestore();
    send.mockRestore();
    connect.mockRestore();
  }
});

test("a quota cache outage leaves usage unknown for all requested scopes", async () => {
  const store = createQuotaStore();
  const send = spyOn(RedisClient.prototype, "send").mockRejectedValueOnce(
    new Error("Cache outage"),
  );
  try {
    expect(await store.read([quotaScope(), quotaScope()])).toEqual([null, null]);
  } finally {
    send.mockRestore();
    await store.close();
  }
});

test("quota snapshots replace removed pools and a retiring connection cannot clear its replacement", async () => {
  const store = createQuotaStore({ prefix: `substrate:test:quota:${crypto.randomUUID()}` });
  const scope: QuotaScope = {
    userId: "owner",
    organizationId: "org",
    userAgentId: crypto.randomUUID(),
    deviceId: crypto.randomUUID(),
    harness: "claude",
  };
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const receivedAt = "2026-12-14T12:00:00.000Z";
  try {
    expect(
      await store.report(scope, {
        connectionId: first,
        receivedAt,
        snapshot: {
          pools: [
            { poolId: "plan", meters: [] },
            { poolId: "credits", meters: [] },
          ],
        },
      }),
    ).toBe(true);
    const replacement = {
      connectionId: second,
      receivedAt,
      snapshot: { pools: [{ poolId: "plan", meters: [] }] },
    };
    expect(await store.report(scope, replacement)).toBe(true);
    // oxlint-disable-next-line deslop/no-repeated-expect-call -- The second report verifies idempotency and must return a different result.
    expect(await store.report(scope, replacement)).toBe(false);
    expect(
      await store.report(scope, {
        ...replacement,
        connectionId: first,
        receivedAt: "2026-12-13T12:00:00Z",
        snapshot: { pools: [] },
      }),
    ).toBe(false);
    expect(await store.report(scope, { connectionId: first, receivedAt, snapshot: null })).toBe(
      false,
    );
    expect(await store.read([scope])).toEqual([
      { pools: [{ poolId: "plan", meters: [] }], receivedAt },
    ]);
    expect(
      await store.read([
        { ...scope, userId: "other" },
        { ...scope, organizationId: "elsewhere" },
        { ...scope, deviceId: crypto.randomUUID() },
        { ...scope, harness: "codex" },
      ]),
    ).toEqual([null, null, null, null]);
    expect(await store.report(scope, { connectionId: second, receivedAt, snapshot: null })).toBe(
      true,
    );
    expect(await store.read([scope])).toEqual([null]);
  } finally {
    await store.report(scope, { connectionId: second, receivedAt, snapshot: null });
    await store.close();
  }
});
