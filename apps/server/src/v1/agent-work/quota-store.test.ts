import { createQuotaStore, type QuotaScope } from "./quota-store";
import { expect, test } from "bun:test";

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
  const receivedAt = "2026-12-14T12:00:00Z";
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
    store.close();
  }
});
