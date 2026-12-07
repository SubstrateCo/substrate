import { fakeTimers } from "../../shared/test-support";
import { createFreemailPolicy } from "./policy";
import { createFreemailRefresh, type FreemailStore } from "./refresh";
import { expect, test } from "bun:test";

function fixture(responses: (Response | Error)[], saved: string[] = []) {
  const clock = fakeTimers();
  let snapshot: NonNullable<Awaited<ReturnType<FreemailStore["read"]>>> = {
    domains: saved,
    nextAttemptAt: new Date(0),
    leaseToken: null,
  };
  let requests = 0;
  let failures = 0;
  const store: FreemailStore = {
    read: async () => snapshot,
    claim: async (now) => {
      if (snapshot.nextAttemptAt > now) return undefined;
      snapshot = { ...snapshot, nextAttemptAt: new Date(+now + 300_000), leaseToken: "lease" };
      return snapshot;
    },
    finish: async (token, result) => {
      if (snapshot.leaseToken !== token) return undefined;
      snapshot = { ...snapshot, ...result, leaseToken: null };
      return snapshot;
    },
  };
  const policy = createFreemailPolicy();
  const worker = createFreemailRefresh({
    store,
    replace: policy.replace,
    timers: clock.timers,
    reportFailure: () => failures++,
    fetch: async () => {
      requests++;
      const response = responses.shift();
      if (response instanceof Error) throw response;
      if (!response) throw new Error("Unexpected provider request");
      return response;
    },
  });
  return { clock, worker, policy, requests: () => requests, failures: () => failures, store };
}

const response = (domains: string[]) => Response.json({ count: domains.length, domains });

test("downloads once a day; 1,000 auth checks make zero provider calls", async () => {
  const f = fixture([response(["blocked.test"]), response(["replacement.test"])]);
  const stop = f.worker.start();
  await f.worker.idle();
  for (let i = 0; i < 1_000; i++) {
    expect(() => f.policy.check("alice@blocked.test")).toThrow();
    expect(() => f.policy.check("alice@company.test")).not.toThrow();
  }
  expect(f.requests()).toBe(1);
  await f.clock.advance(24 * 3_600_000 - 1);
  expect(f.requests()).toBe(1);
  await f.clock.advance(1);
  expect(f.requests()).toBe(2);
  expect(() => f.policy.check("alice@blocked.test")).not.toThrow();
  expect(() => f.policy.check("alice@replacement.test")).toThrow();
  await stop();
  expect(f.clock.pending()).toEqual([]);
});

test.each(["7200", "Thu, 01 Jan 1970 02:00:00 GMT"])(
  "honors Retry-After %s across restarts without losing the saved list",
  async (retryAfter) => {
    const f = fixture(
      [
        new Response(null, { status: 429, headers: { "Retry-After": retryAfter } }),
        response(["fresh.test"]),
      ],
      ["saved.test"],
    );
    const stop = f.worker.start();
    await f.worker.idle();
    expect(() => f.policy.check("alice@saved.test")).toThrow();
    let otherRequests = 0;
    const other = createFreemailRefresh({
      store: f.store,
      replace: () => {},
      timers: f.clock.timers,
      reportFailure: () => {},
      fetch: async () => {
        otherRequests++;
        throw new Error("Must not fetch while cooling down");
      },
    });
    const stopOther = other.start();
    await other.idle();
    expect(otherRequests).toBe(0);
    await stopOther();
    await f.clock.advance(2 * 3_600_000 - 1);
    expect(f.requests()).toBe(1);
    await f.clock.advance(1);
    expect(f.requests()).toBe(2);
    expect(f.failures()).toBe(1);
    await stop();
  },
);

test.each([
  new Error("Network unavailable"),
  new Response(null, { status: 503 }),
  Response.json({ count: 1, domains: [] }),
  Response.json({ count: 1, domains: ["com"] }),
  Response.json({ count: 2, domains: ["blocked.test"] }),
  new Response("invalid JSON"),
  new Response(" ".repeat(10 * 1024 * 1024 + 1)),
])("bad downloads retain the saved list and retry no sooner than five minutes: %p", async (bad) => {
  const f = fixture([bad, response(["fresh.test"])], ["saved.test"]);
  const stop = f.worker.start();
  await f.worker.idle();
  expect(() => f.policy.check("alice@saved.test")).toThrow();
  expect(f.failures()).toBe(1);
  await f.clock.advance(299_999);
  expect(f.requests()).toBe(1);
  await f.clock.advance(1);
  expect(f.requests()).toBe(2);
  await stop();
});
