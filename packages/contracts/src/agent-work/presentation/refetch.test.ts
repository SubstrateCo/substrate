import { agentWorkRefetch } from "./refetch";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

type View = { refreshInMs: number | null };

/**
 * Reads a view for five minutes as a query observer does: after each read it waits for the
 * interval the rule gives, and stops when the rule gives none.
 */
function readsOverFiveMinutes(live: boolean, refreshInMs: (read: number) => number | null) {
  const interval = agentWorkRefetch(live, (view: View) => view.refreshInMs);
  let reads = 0;
  for (;;) {
    reads++;
    const state = { data: { refreshInMs: refreshInMs(reads) }, dataUpdatedAt: Date.now() };
    const wait = interval({ state });
    if (wait === false || Date.now() + wait > 5 * 60_000) return reads;
    vi.advanceTimersByTime(wait);
  }
}

test("without live realtime, agent work polls every 30 seconds", () => {
  expect(readsOverFiveMinutes(false, () => null)).toBe(11);
});

test("with live realtime, agent work reads again only when it changes by time alone", () => {
  expect(readsOverFiveMinutes(true, () => null)).toBe(1);
  // The server says the view changes in a minute, then nothing more.
  expect(readsOverFiveMinutes(true, (read) => (read === 1 ? 60_000 : null))).toBe(2);
  // The read lands a moment after the server's time, never before it.
  const interval = agentWorkRefetch(true, (view: View) => view.refreshInMs);
  expect(interval({ state: { data: { refreshInMs: 60_000 }, dataUpdatedAt: Date.now() } })).toBe(
    61_000,
  );
  expect(interval({ state: { data: undefined, dataUpdatedAt: 0 } })).toBe(false);
});

test("a due time 30 days ahead reads again within a timer's range, not in a tight loop", () => {
  const interval = agentWorkRefetch(true, (view: View) => view.refreshInMs);
  const wait = interval({
    state: { data: { refreshInMs: 30 * 24 * 60 * 60_000 }, dataUpdatedAt: Date.now() },
  });
  expect(wait).toBeLessThanOrEqual(6 * 60 * 60_000);
  expect(wait).toBeGreaterThanOrEqual(1_000);
});
