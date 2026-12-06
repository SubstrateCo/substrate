import type { RecordAspect } from "@substrate/contracts/realtime";
import type { QueryRows } from "@substrate/contracts/tables/input";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { testRealtimeCache } from "../realtime/test-support";
import { invalidateRowWrite } from "./invalidation";
import {
  tablePeopleQueryOptions,
  tableQueryOptions,
  tableRowsQueryOptions,
  tablesQueryOptions,
} from "./options";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const page = tableRowsQueryOptions("org", {
  tableId: "table",
  filters: [],
  sort: null,
  limit: 20,
}).queryKey;
const rows = [page, [...queryKeys.tables("org"), "row", "row"]];
const count = [tablesQueryOptions("org").queryKey, tableQueryOptions("org", "table").queryKey];
// Views a cell edit cannot change: where the table is named, and who needs the reader.
const quiet = [
  queryKeys.notificationGroupLists("org"),
  queryKeys.notificationEvents("org"),
  queryKeys.responsible("org"),
  tableQueryOptions("org", "other").queryKey,
];

/** Active views with their read counts. Row details name their table, as the cache expects. */
function views(keys: QueryKey[]) {
  const client = new QueryClient();
  const reads = keys.map(() => 0);
  const stops = keys.map((queryKey, i) => {
    const read = async () => {
      reads[i]!++;
      return { tableEntityId: "table", rows: [], pages: [] };
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: { tableEntityId: "table", rows: [], pages: [] },
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  return {
    client,
    reads,
    stop: () => {
      stops.forEach((stop) => stop());
      client.clear();
    },
  };
}

async function readsAfterHint(aspects: RecordAspect[]) {
  const { client, reads, stop } = views([...rows, ...count, ...quiet]);
  const cache = testRealtimeCache(client);
  try {
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "records",
      entityType: "table",
      entityId: "table",
      location: null,
      aspects,
    });
    await advanceTimersAsync(50);
    return reads;
  } finally {
    cache.dispose();
    stop();
  }
}

test("a cell edit hint reads the table's rows, not its detail, list or where it is named", async () => {
  // Before, a cell edit hinted the table's detail, which reads every view here but the other table.
  expect(await readsAfterHint(["detail", "activity"])).toEqual([1, 1, 1, 1, 1, 1, 1, 0]);
  expect(await readsAfterHint(["activity", "rows"])).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
});

test("rows that come or go also read the row count", async () => {
  expect(await readsAfterHint(["activity", "rows", "count"])).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
});

test("a hint that names changed rows reads only the pages and open rows that can show them", async () => {
  const client = new QueryClient();
  const input = (more: Partial<QueryRows>) => ({
    tableId: "table",
    filters: [],
    sort: null,
    limit: 2,
    ...more,
  });
  const page = (rows: string[]) => ({
    rows: rows.map((entityId) => ({ entityId, tableEntityId: "table" })),
  });
  const views: [QueryKey, unknown][] = [
    // Default order, showing the changed row: read.
    [tableRowsQueryOptions("org", input({})).queryKey, page(["changed", "a"])],
    // Default order, other rows only: a cell edit cannot move a row onto it.
    [tableRowsQueryOptions("org", input({ cursor: "a" })).queryKey, page(["b", "c"])],
    // Filtered: the edit may bring the row into it.
    [
      tableRowsQueryOptions("org", input({ filters: [{ fieldId: "x", operator: "eq", value: 1 }] }))
        .queryKey,
      page(["d"]),
    ],
    // Open rows: only the changed one is read.
    [
      [...queryKeys.tables("org"), "row", "changed"],
      { entityId: "changed", tableEntityId: "table" },
    ],
    [[...queryKeys.tables("org"), "row", "b"], { entityId: "b", tableEntityId: "table" }],
  ];
  const reads = views.map(() => 0);
  const stops = views.map(([queryKey, data], i) => {
    const read = async () => {
      reads[i]!++;
      return data;
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  const cache = testRealtimeCache(client);
  try {
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "records",
      entityType: "table",
      entityId: "table",
      location: null,
      aspects: ["activity", "rows"],
      rowIds: ["changed"],
    });
    await advanceTimersAsync(50);
    // Without row IDs, every view here is read.
    expect(reads).toEqual([1, 0, 1, 1, 0]);
  } finally {
    cache.dispose();
    stops.forEach((stop) => stop());
    client.clear();
  }
});

test("a renamed row reads the pages that list it, not every rows page of its table", async () => {
  const client = new QueryClient();
  const input = (cursor?: string) => ({
    tableId: "table",
    filters: [],
    sort: null,
    limit: 2,
    cursor,
  });
  const page = (rows: string[]) => ({
    rows: rows.map((entityId) => ({ entityId, tableEntityId: "table" })),
  });
  const views: [QueryKey, unknown][] = [
    [tableRowsQueryOptions("org", input()).queryKey, page(["renamed", "a"])],
    [tableRowsQueryOptions("org", input("a")).queryKey, page(["b", "c"])],
  ];
  const reads = views.map(() => 0);
  const stops = views.map(([queryKey, data], i) => {
    const read = async () => {
      reads[i]!++;
      return data;
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  const cache = testRealtimeCache(client);
  try {
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "records",
      entityType: "table_row",
      entityId: "renamed",
      location: "table",
      aspects: ["detail"],
    });
    await advanceTimersAsync(50);
    // Before, the row's detail hint read every rows page of the table: [1, 1].
    expect(reads).toEqual([1, 0]);
  } finally {
    cache.dispose();
    stops.forEach((stop) => stop());
    client.clear();
  }
});

test("table hints never read the assignable people; a profile change does", async () => {
  const people = tablePeopleQueryOptions("org", "table").queryKey;
  const { client, reads, stop } = views([tableQueryOptions("org", "table").queryKey, people]);
  const cache = testRealtimeCache(client);
  const change = { version: 1 as const, type: "change" as const, organizationId: "org" };
  try {
    await cache.receive({
      ...change,
      id: crypto.randomUUID(),
      domain: "records",
      entityType: "table",
      entityId: "table",
      location: null,
      aspects: ["detail", "activity"],
    });
    await advanceTimersAsync(50);
    // Before, the people came with the table detail: every table hint read them again.
    expect(reads).toEqual([1, 0]);
    await cache.receive({ ...change, id: crypto.randomUUID(), domain: "profile" });
    await advanceTimersAsync(50);
    expect(reads[1]).toBe(1);
  } finally {
    cache.dispose();
    stop();
  }
});

test("the writer of a cell refreshes the rows, not the table's detail or list", async () => {
  const { client, reads, stop } = views([...rows, ...count, ...quiet]);
  try {
    await invalidateRowWrite(client, "org", "table", { rowIds: ["row"], countChanged: false });
    expect(reads).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
  } finally {
    stop();
  }
});

test("while realtime is live, a cell writer shows the rows it wrote and leaves the read to the write's hint", async () => {
  const client = new QueryClient();
  const before = { entityId: "row", tableEntityId: "table", title: "Old", version: 1, values: {} };
  const written = {
    ...before,
    title: "New",
    version: 2,
    values: { name: "New", notes: "Hidden column" },
  };
  const visiblePage = tableRowsQueryOptions("org", {
    tableId: "table",
    filters: [],
    sort: null,
    columnIds: ["name"],
    limit: 20,
  }).queryKey;
  const labels = queryKeys.recordLabels("org", ["row"]);
  const reads = { page: 0, labels: 0 };
  const readPage = async () => {
    reads.page++;
    return { rows: [{ ...written, values: { name: "New" } }], nextCursor: null, schemaVersion: 1 };
  };
  const readLabels = async () => {
    reads.labels++;
    return [];
  };
  const stops = [
    new QueryObserver(client, {
      queryKey: visiblePage,
      initialData: { rows: [before], nextCursor: null, schemaVersion: 1 },
      staleTime: Infinity,
      queryFn: () => readPage(),
    }).subscribe(() => {}),
    new QueryObserver(client, {
      queryKey: labels,
      initialData: [],
      staleTime: Infinity,
      queryFn: () => readLabels(),
    }).subscribe(() => {}),
  ];
  const cache = testRealtimeCache(client);
  try {
    await invalidateRowWrite(client, "org", "table", {
      rowIds: ["row"],
      countChanged: false,
      written: [written],
      live: true,
    });
    expect(client.getQueryData(visiblePage)).toMatchObject({
      rows: [{ title: "New", version: 2, values: { name: "New" } }],
    });
    expect(reads).toEqual({ page: 0, labels: 1 });
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "records",
      entityType: "table",
      entityId: "table",
      location: null,
      aspects: ["activity", "rows"],
      rowIds: ["row"],
    });
    await advanceTimersAsync(50);
    // Before, the writer read the page itself and its echo read it again.
    expect(reads.page).toBe(1);
  } finally {
    cache.dispose();
    stops.forEach((stop) => stop());
    client.clear();
  }
});
