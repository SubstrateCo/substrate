import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { createIntentPrefetch } from "./intent-prefetch";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

const clients: QueryClient[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.useRealTimers();
});

function fixture() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  clients.push(client);
  const prefetch = createIntentPrefetch(client);
  const reads: string[] = [];
  const aborted: string[] = [];
  const complete = new Map<string, () => void>();
  const options = (id: string, organizationId = "org") => ({
    queryKey: ["organization", organizationId, "detail", id],
    queryFn: ({ signal }: { signal: AbortSignal }) => {
      reads.push(`${organizationId}/${id}`);
      return new Promise<string>((resolve, reject) => {
        complete.set(`${organizationId}/${id}`, () => resolve(`${organizationId}/${id}`));
        signal.addEventListener("abort", () => {
          aborted.push(`${organizationId}/${id}`);
          reject(new Error("aborted"));
        });
      });
    },
    retry: false,
  });
  const dwell = () => advanceTimersAsync(120, 120);
  return { client, prefetch, reads, aborted, complete, options, dwell };
}

test("intent prefetch: scanning 100 rows under the dwell budget makes zero reads", async () => {
  const f = fixture();
  for (let row = 0; row < 100; row++) {
    const intent = f.prefetch(f.options(String(row)));
    intent.enter();
    await advanceTimersAsync(20, 20);
    intent.leave();
  }
  await f.dwell();
  expect(f.reads).toEqual([]);
});

test("intent prefetch: a sustained intent warms navigation once and a warm revisit makes zero extra reads", async () => {
  const f = fixture();
  const options = f.options("conversation");
  const intent = f.prefetch(options);
  intent.enter();
  await f.dwell();
  expect(f.reads).toEqual(["org/conversation"]);
  f.complete.get("org/conversation")!();
  await advanceTimersAsync();
  intent.commit();
  // The real navigation query must reuse the prefetched result, not just skip a read.
  expect(await f.client.query(options)).toBe("org/conversation");
  const revisit = f.prefetch(options);
  revisit.enter();
  await f.dwell();
  expect(f.reads).toHaveLength(1);
});

test("intent prefetch: duplicate rows share one read until the last intent leaves", async () => {
  const f = fixture();
  const a = f.prefetch(f.options("same"));
  const b = f.prefetch(f.options("same"));
  a.enter();
  b.enter();
  await f.dwell();
  expect(f.reads).toEqual(["org/same"]);
  a.leave();
  expect(f.aborted).toEqual([]);
  b.leave();
  await advanceTimersAsync();
  expect(f.aborted).toEqual(["org/same"]);
  expect(f.client.getQueryState(f.options("same").queryKey)?.data).toBeUndefined();
});

test("intent prefetch: concurrent speculative work is capped at two reads and expires", async () => {
  const f = fixture();
  const intents = ["a", "b", "c"].map((id) => f.prefetch(f.options(id)));
  intents.forEach((intent) => intent.enter());
  await f.dwell();
  expect(f.reads).toEqual(["org/a", "org/b"]);
  await advanceTimersAsync(5_000, 5_000);
  expect(f.aborted).toEqual(["org/a", "org/b"]);
  intents[2]!.leave();
  intents[2]!.enter();
  await f.dwell();
  expect(f.reads).toEqual(["org/a", "org/b", "org/c"]);
});

test("intent prefetch: click adoption survives duplicate-row cleanup before navigation mounts", async () => {
  const f = fixture();
  const options = f.options("adopted");
  const a = f.prefetch(options);
  const b = f.prefetch(options);
  a.enter();
  b.enter();
  await f.dwell();
  a.commit();
  b.dispose();
  a.dispose();
  await advanceTimersAsync(5_000, 5_000);
  expect(f.aborted).toEqual([]);
  const navigation = f.client.query(options);
  f.complete.get("org/adopted")!();
  expect(await navigation).toBe("org/adopted");
  expect(f.reads).toHaveLength(1);
});

test("intent prefetch: leaving does not cancel a request adopted by a mounted view", async () => {
  const f = fixture();
  const options = f.options("view");
  const intent = f.prefetch(options);
  intent.enter();
  await f.dwell();
  const observer = new QueryObserver(f.client, options);
  const unsubscribe = observer.subscribe(() => {});
  try {
    intent.leave();
    expect(f.aborted).toEqual([]);
    f.complete.get("org/view")!();
    await advanceTimersAsync();
    expect(observer.getCurrentResult().data).toBe("org/view");
    expect(f.reads).toHaveLength(1);
  } finally {
    unsubscribe();
  }
});

test("intent prefetch: existing foreground work is neither duplicated nor cancelled", async () => {
  const f = fixture();
  const options = f.options("foreground");
  const foreground = f.client.query(options);
  const intent = f.prefetch(options);
  intent.enter();
  await f.dwell();
  intent.leave();
  expect(f.aborted).toEqual([]);
  f.complete.get("org/foreground")!();
  expect(await foreground).toBe("org/foreground");
  expect(f.reads).toHaveLength(1);
});

test("intent prefetch: cleanup after warming cannot cancel a later foreground refresh", async () => {
  const f = fixture();
  const options = f.options("refresh");
  const intent = f.prefetch(options);
  intent.enter();
  await f.dwell();
  f.complete.get("org/refresh")!();
  await advanceTimersAsync();
  await f.client.invalidateQueries({ queryKey: options.queryKey });
  const foreground = f.client.query(options);
  intent.leave();
  expect(f.aborted).toEqual([]);
  f.complete.get("org/refresh")!();
  expect(await foreground).toBe("org/refresh");
  expect(f.reads).toEqual(["org/refresh", "org/refresh"]);
});

test("intent prefetch: workspace change cancels old intent and cannot reuse another workspace's detail", async () => {
  const f = fixture();
  const old = f.prefetch(f.options("same", "old"));
  old.enter();
  old.dispose();
  const current = f.prefetch(f.options("same", "current"));
  current.enter();
  await f.dwell();
  expect(f.reads).toEqual(["current/same"]);
  f.complete.get("current/same")!();
  await advanceTimersAsync();
  expect(f.client.getQueryData(f.options("same", "old").queryKey)).toBeUndefined();
  expect(f.client.getQueryData(f.options("same", "current").queryKey)).toBe("current/same");
});

test("intent prefetch: invalidation permits a new read instead of treating revoked data as warm", async () => {
  const f = fixture();
  const options = f.options("invalidated");
  f.client.setQueryData(options.queryKey, "old value");
  await f.client.invalidateQueries({ queryKey: options.queryKey });
  const intent = f.prefetch(options);
  intent.enter();
  await f.dwell();
  expect(f.reads).toEqual(["org/invalidated"]);
  f.complete.get("org/invalidated")!();
  await advanceTimersAsync();
  expect(f.client.getQueryData(options.queryKey)).toBe("org/invalidated");
});

test("intent prefetch: a link can warm a later visit after its previous navigation was adopted", async () => {
  const f = fixture();
  const options = f.options("revisit");
  const intent = f.prefetch(options);
  intent.enter();
  await f.dwell();
  intent.commit();
  f.complete.get("org/revisit")!();
  await advanceTimersAsync();
  await f.client.invalidateQueries({ queryKey: options.queryKey });
  intent.enter();
  await f.dwell();
  expect(f.reads).toEqual(["org/revisit", "org/revisit"]);
  intent.leave();
  await advanceTimersAsync();
  expect(f.aborted).toEqual(["org/revisit"]);
});
