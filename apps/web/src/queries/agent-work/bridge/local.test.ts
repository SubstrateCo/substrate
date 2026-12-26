import type { TurnEventView } from "@substrate/contracts/agent-work";
import { turnEventsPageSize, type UsageReport } from "@substrate/contracts/agent-work/desktop";

import { QueryClient } from "@tanstack/react-query";

import { loadTurnEvents, turnEventsOptions, usageOptions } from "./local";
import { expect, test } from "bun:test";

function event(seq: number): TurnEventView {
  return {
    turnId: "turn",
    seq,
    attempt: 1,
    kind: "activity",
    itemId: null,
    data: { text: `step ${seq}` },
    createdAt: new Date(seq).toISOString(),
  };
}

function bridge(stored: TurnEventView[]) {
  const requests: number[] = [];
  return {
    requests,
    read: async (after: number) => {
      requests.push(after);
      return stored.filter((item) => item.seq > after).slice(0, turnEventsPageSize);
    },
  };
}

const sequence = (count: number) => Array.from({ length: count }, (_, index) => event(index + 1));

test("usage reads the local bridge for the selected organization and window, isolated by owner", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const client = new QueryClient();
  const requests: { organizationId: string; days: number }[] = [];
  const report: UsageReport = { buckets: [], rows: [] };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      substrateAgentWork: {
        usage: async (input: { organizationId: string; days: number }) => {
          requests.push(input);
          return report;
        },
      },
    },
  });
  try {
    const options = usageOptions("user", "org", 7);
    expect(await client.query(options)).toEqual(report);
    expect(requests).toEqual([{ organizationId: "org", days: 7 }]);
    expect(client.getQueryData(usageOptions("other-user", "org", 7).queryKey)).toBeUndefined();
    expect(client.getQueryData(usageOptions("user", "other-org", 7).queryKey)).toBeUndefined();
    expect(client.getQueryData(usageOptions("user", "org", 30).queryKey)).toBeUndefined();
    expect(usageOptions("", "org", 7).enabled).toBe(false);
    expect(usageOptions("user", "", 7).enabled).toBe(false);
    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    expect(usageOptions("user", "org", 7).enabled).toBe(false);
  } finally {
    client.clear();
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("refreshing 10,000 transcript events reads only the cursor when idle and copies history once on append", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const client = new QueryClient();
  const stored = sequence(10_000);
  const source = bridge(stored);
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      substrateAgentWork: { turnEvents: (_id: string, after: number) => source.read(after) },
    },
  });
  try {
    const options = turnEventsOptions("user", "org", "turn");
    let reads = 0;
    const cached = stored.slice();
    cached.forEach((item, index) => {
      Object.defineProperty(cached, index, {
        get() {
          reads++;
          return item;
        },
      });
    });
    client.setQueryData(options.queryKey, cached);
    reads = 0;
    const same = await client.query(options);
    expect(reads).toBe(1);
    expect(same).toBe(cached);
    stored.push(event(10_001));
    reads = 0;
    const updated = await client.query(options);
    expect(reads).toBeLessThanOrEqual(10_001);
    expect(source.requests).toEqual([10_000, 10_000]);
    expect(cached).toHaveLength(10_000);
    expect(updated.at(-1)?.seq).toBe(10_001);
    expect(updated[0]).toBe(stored[0]);
  } finally {
    client.clear();
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("loads every event of a turn that is longer than one page", async () => {
  const stored = sequence(turnEventsPageSize * 2 + 5);
  const source = bridge(stored);

  const events = await loadTurnEvents(source.read);

  expect(events.map((item) => item.seq)).toEqual(stored.map((item) => item.seq));
});

test("a refetch reads only the events after the cached ones", async () => {
  const stored = sequence(turnEventsPageSize + 20);
  const cached = stored.slice(0, turnEventsPageSize + 10);
  const source = bridge(stored);

  const events = await loadTurnEvents(source.read, cached);

  expect(source.requests).toEqual([turnEventsPageSize + 10]);
  expect(events.map((item) => item.seq)).toEqual(stored.map((item) => item.seq));
});

test("an abandoned transcript does not request another page", async () => {
  const controller = new AbortController();
  const requests: number[] = [];
  const cancellation = new DOMException("Aborted", "AbortError");
  const result = loadTurnEvents(
    async (after) => {
      requests.push(after);
      controller.abort(cancellation);
      return after === 0 ? sequence(turnEventsPageSize) : [];
    },
    [],
    controller.signal,
  );
  expect(await result.catch((error) => error)).toBe(cancellation);
  expect(requests).toEqual([0]);
});

test("a cancelled transcript does not start reading", async () => {
  const controller = new AbortController();
  controller.abort();
  const source = bridge(sequence(1));
  expect(await loadTurnEvents(source.read, [], controller.signal).catch((error) => error)).toBe(
    controller.signal.reason,
  );
  expect(source.requests).toEqual([]);
});
