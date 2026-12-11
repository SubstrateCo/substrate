import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { testRealtimeCache } from "./test-support";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("table hints refresh visible rows once and stale inactive rows without reading other tables", async () => {
  const client = new QueryClient();
  const pageInput = {
    tableId: "table",
    filters: [{ columnId: "status", operator: "eq", value: "open" }],
    sort: { columnId: "name", direction: "asc" },
    columnIds: ["name"],
    limit: 20,
  };
  const entries = [
    { key: [...queryKeys.tables("org"), "rows", pageInput], active: true, affected: true },
    { key: [...queryKeys.tables("org"), "row", "visible"], active: true, affected: true },
    {
      key: [...queryKeys.tables("org"), "rows", { ...pageInput, cursor: "next" }],
      active: false,
      affected: true,
    },
    { key: [...queryKeys.tables("org"), "row", "inactive"], active: false, affected: true },
    {
      key: [...queryKeys.tables("org"), "rows", { tableId: "other" }],
      active: true,
      affected: false,
    },
    { key: [...queryKeys.tables("org"), "row", "other"], active: true, affected: false },
    {
      key: [...queryKeys.tables("other-org"), "rows", pageInput],
      active: true,
      affected: false,
    },
    { key: [...queryKeys.tables("other-org"), "row", "visible"], active: true, affected: false },
  ];
  const reads = entries.map(() => 0);
  const observers = entries.map(({ key: queryKey, affected }, i) => {
    const data = queryKey.includes("rows")
      ? { rows: [] }
      : { tableEntityId: affected ? "table" : "other", values: {} };
    const read = async () => {
      reads[i]++;
      return { ...data, version: 2 };
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: { ...data, version: 1 },
      staleTime: Infinity,
      queryFn: () => read(),
    });
  });
  const stops = observers.flatMap((observer, i) =>
    entries[i]!.active ? [observer.subscribe(() => {})] : [],
  );
  const cache = testRealtimeCache(client);
  try {
    for (let i = 0; i < 2; i++)
      await cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "records",
        entityType: "table",
        entityId: "table",
        location: null,
        aspects: ["detail", "activity"],
      });
    await advanceTimersAsync(50);

    expect(reads).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
    for (const [i, entry] of entries.entries()) {
      const state = client.getQueryState(entry.key);
      expect(state?.isInvalidated).toBe(entry.affected && !entry.active);
      expect(observers[i]!.getCurrentResult().data?.version).toBe(
        entry.affected && entry.active ? 2 : 1,
      );
    }
  } finally {
    cache.dispose();
    stops.forEach((stop) => stop());
    client.clear();
  }
});
