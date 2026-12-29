import { recordHint } from "@substrate/contracts/realtime";

import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { recordTargets } from "../records/targets";
import { invalidateTargets } from "../targets";
import { invalidateRowWrite } from "./invalidation";
import { tableRowsQueryOptions } from "./options";
import { expect, spyOn, test } from "bun:test";

test("row hints stale pages that can show a changed row and leave other tables and pages alone", async () => {
  const client = new QueryClient();
  const input = { tableId: "table", limit: 2, filters: [], sort: null };
  const entries = [
    { key: tableRowsQueryOptions("org", input).queryKey, ids: ["changed"], affected: true },
    {
      key: tableRowsQueryOptions("org", { ...input, cursor: "next" }).queryKey,
      ids: ["other"],
      affected: false,
    },
    {
      key: tableRowsQueryOptions("org", {
        ...input,
        filters: [{ fieldId: "x", operator: "eq", value: 1 }],
      }).queryKey,
      ids: ["other"],
      affected: true,
    },
    {
      key: tableRowsQueryOptions("org", { ...input, tableId: "other" }).queryKey,
      ids: ["changed"],
      affected: false,
    },
    { key: tableRowsQueryOptions("other-org", input).queryKey, ids: ["changed"], affected: false },
  ];
  try {
    for (const entry of entries)
      client.setQueryData(entry.key, {
        rows: entry.ids.map((entityId) => ({
          entityId,
          tableEntityId: "table",
          title: entityId,
          version: 1,
          values: {},
        })),
        nextCursor: null,
        schemaVersion: 1,
      });
    await invalidateTargets(
      client,
      recordTargets("org", {
        entityType: "table",
        entityId: "table",
        location: null,
        aspects: ["rows"],
        rowIds: ["changed"],
      }),
    );
    expect(entries.map(({ key }) => client.getQueryState(key)?.isInvalidated)).toEqual(
      entries.map(({ affected }) => affected),
    );
  } finally {
    client.clear();
  }
});

test("a count-only hint stales the overview, not the table detail or rows", async () => {
  const client = new QueryClient();
  const keys = [
    [...queryKeys.tables("org"), "list"],
    [...queryKeys.tables("org"), "table", "table"],
    tableRowsQueryOptions("org", { tableId: "table", filters: [], sort: null, limit: 20 }).queryKey,
  ];
  try {
    for (const key of keys) client.setQueryData(key, { rows: [] });
    const hint = recordHint(
      "org",
      { entityId: "table", entityType: "table", accessEntityId: "table" },
      ["count"],
    );
    await invalidateTargets(client, recordTargets("org", hint));
    expect(keys.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([
      true,
      false,
      false,
    ]);
  } finally {
    client.clear();
  }
});

test("a live cell write updates cached rows without adding hidden cells to a projected page", async () => {
  const client = new QueryClient();
  const key = tableRowsQueryOptions("org", {
    tableId: "table",
    columnIds: ["name"],
    filters: [],
    sort: null,
    limit: 20,
  }).queryKey;
  const before = { entityId: "row", tableEntityId: "table", title: "Old", version: 1, values: {} };
  client.setQueryData(key, { rows: [before], nextCursor: null, schemaVersion: 1 });
  const scans = spyOn(client.getQueryCache(), "getAll");
  try {
    let hiddenReads = 0;
    const values = {
      name: "New",
      get notes() {
        hiddenReads++;
        return "Hidden";
      },
    };
    await invalidateRowWrite(client, "org", "table", {
      rowIds: ["row"],
      countChanged: false,
      live: true,
      written: [{ ...before, title: "New", version: 2, values }],
    });
    expect(client.getQueryData(key)).toEqual({
      rows: [{ ...before, title: "New", version: 2, values: { name: "New" } }],
      nextCursor: null,
      schemaVersion: 1,
    });
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    expect(scans.mock.calls.length).toBeLessThanOrEqual(2);
    expect(hiddenReads).toBe(0);
  } finally {
    scans.mockRestore();
    client.clear();
  }
});

test("a live bulk write checks cached label groups with one pass over changed IDs", async () => {
  const client = new QueryClient();
  const changed = queryKeys.recordLabels("org", ["row-49"]);
  const unrelated = queryKeys.recordLabels(
    "org",
    Array.from({ length: 20 }, (_, i) => `other-${i}`),
  );
  const foreign = queryKeys.recordLabels("elsewhere", ["row-49"]);
  for (const key of [changed, unrelated, foreign]) client.setQueryData(key, []);
  let reads = 0;
  const rowIds = Array.from({ length: 50 }, (_, i) => `row-${i}`);
  const written = rowIds.map((entityId) => ({
    entityId,
    tableEntityId: "table",
    title: "New",
    version: 2,
    values: {},
  }));
  Object.defineProperty(rowIds, 49, {
    get() {
      reads++;
      return "row-49";
    },
  });
  try {
    await invalidateRowWrite(client, "org", "table", {
      rowIds,
      countChanged: false,
      live: true,
      written,
    });
    expect(client.getQueryState(changed)?.isInvalidated).toBe(true);
    expect(client.getQueryState(unrelated)?.isInvalidated).toBe(false);
    expect(client.getQueryState(foreign)?.isInvalidated).toBe(false);
    expect(reads).toBeLessThanOrEqual(1);
  } finally {
    client.clear();
  }
});

test.each([
  { live: false, countChanged: false, hasWritten: true },
  { live: true, countChanged: true, hasWritten: true },
  { live: true, countChanged: false, hasWritten: false },
])(
  "row writes skip the fast-path lookup scan for %j",
  async ({ live, countChanged, hasWritten }) => {
    const client = new QueryClient();
    const key = tableRowsQueryOptions("org", {
      tableId: "table",
      filters: [],
      sort: null,
      limit: 20,
    }).queryKey;
    const row = { entityId: "row", tableEntityId: "table", title: "Old", version: 1, values: {} };
    client.setQueryData(key, { rows: [row], nextCursor: null, schemaVersion: 1 });
    const scans = spyOn(client.getQueryCache(), "findAll");
    try {
      await invalidateRowWrite(client, "org", "table", {
        rowIds: ["row"],
        countChanged,
        live,
        written: hasWritten ? [row] : undefined,
      });
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
      expect(scans).not.toHaveBeenCalledWith({ queryKey: queryKeys.tables("org") });
    } finally {
      scans.mockRestore();
      client.clear();
    }
  },
);
