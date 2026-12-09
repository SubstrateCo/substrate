import { fakeTimers } from "../../shared/test-support";
import { createFreemailPolicy } from "./policy";
import { createFreemailRefresh, type FreemailStore } from "./refresh";
import { expect, test } from "bun:test";

function fixture(responses: (Response | Error)[], saved: string[] = []) {
  const clock = fakeTimers();
  let snapshot: NonNullable<Awaited<ReturnType<FreemailStore["read"]>>> = {
    domains: saved,
    fetchedAt: null,
  };
  let requests = 0;
  let failures = 0;
  const store: FreemailStore = {
    read: async () => snapshot,
    save: async (domains, fetchedAt) => {
      snapshot = { domains, fetchedAt };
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

test.each(["7200", "Thu, 01 Jan 1970 02:00:00 GMT", "172800"])(
  "honors Retry-After %s locally without sharing the cooldown",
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
        throw new Error("Other replica refreshes independently");
      },
    });
    const stopOther = other.start();
    await other.idle();
    expect(otherRequests).toBe(1);
    await stopOther();
    const delay = retryAfter === "172800" ? 48 * 3_600_000 : 2 * 3_600_000;
    await f.clock.advance(delay - 1);
    expect(f.requests()).toBe(1);
    await f.clock.advance(1);
    expect(f.requests()).toBe(2);
    expect(f.failures()).toBe(1);
    await stop();
  },
);

test("a fresh saved snapshot loads on restart without a provider request", async () => {
  const f = fixture([response(["saved.test"])]);
  const stop = f.worker.start();
  await f.worker.idle();
  await stop();
  let requests = 0;
  const restarted = createFreemailRefresh({
    store: f.store,
    replace: f.policy.replace,
    timers: f.clock.timers,
    reportFailure: () => {},
    fetch: async () => {
      requests++;
      return response(["fresh.test"]);
    },
  });
  const stopRestarted = restarted.start();
  await restarted.idle();
  expect(() => f.policy.check("alice@saved.test")).toThrow();
  expect(requests).toBe(0);
  await f.clock.advance(24 * 3_600_000);
  expect(requests).toBe(1);
  expect(() => f.policy.check("alice@fresh.test")).toThrow();
  await stopRestarted();
});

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
