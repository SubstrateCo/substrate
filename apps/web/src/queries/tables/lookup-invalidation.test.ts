import type { RowCells, TableColumn } from "@substrate/contracts/tables/input";

import { QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { changePolicy } from "../realtime/domain-policy";
import { testChange, testRealtimeCache } from "../realtime/test-support";
import { recordTargets } from "../records/targets";
import { invalidateTargets, tableLookupTargets } from "../targets";
import { queryAt, testQueryClient } from "../test-support";
import {
  lookupDependencies,
  lookupDependenciesFromReferences,
  lookupReferences,
} from "./dependencies";
import { invalidateRowWrite } from "./invalidation";
import { tableRowsQueryOptions } from "./options";
import { countArrayReads } from "@/test-support/array-reads";
import { expect, test } from "bun:test";

const targetTable = "00000000-0000-4000-8000-000000000001";
const changed = "00000000-0000-4000-8000-000000000002";
const other = "00000000-0000-4000-8000-000000000003";
const reference = "00000000-0000-4000-8000-000000000004";
const lookup = "00000000-0000-4000-8000-000000000005";
const columns: TableColumn[] = [
  {
    id: reference,
    name: "Linked row",
    type: "record",
    types: ["table_row"],
    targetTableId: targetTable,
    multiple: false,
  },
  {
    id: lookup,
    name: "Amount",
    type: "lookup",
    referenceFieldId: reference,
    targetFieldId: "amount",
  },
];

function values(id: string, title: string | null = "Target"): RowCells {
  return { [reference]: [{ entityType: "table_row", entityId: id, title }] };
}

function page(id: string, title: string | null = "Target", schema = columns) {
  return {
    rows: [
      {
        entityId: "source-row",
        tableEntityId: "source",
        title: "Source",
        version: 1,
        values: { [lookup]: "10" },
      },
    ],
    lookupDependencies: lookupDependencies(schema, [{ values: values(id, title) }]),
    nextCursor: null,
    schemaVersion: 1,
  };
}

function seed() {
  const client = testQueryClient();
  const entries: [string, QueryKey, ReturnType<typeof page>][] = [
    [
      "linked",
      tableRowsQueryOptions("org", {
        tableId: "source",
        columnIds: [lookup],
        filters: [],
        sort: null,
        limit: 20,
      }).queryKey,
      page(changed),
    ],
    [
      "locked",
      [...queryKeys.tables("org"), "row", "locked"],
      { ...page(changed, null), ...page(changed, null).rows[0] },
    ],
    [
      "other-row",
      [...queryKeys.tables("org"), "rows", { tableId: "source", cursor: "next" }],
      page(other),
    ],
    [
      "no-lookup",
      [...queryKeys.tables("org"), "rows", { tableId: "plain" }],
      page(changed, "Target", []),
    ],
    ["other-org", [...queryKeys.tables("other-org"), "rows", { tableId: "source" }], page(changed)],
  ];
  for (const [, key, data] of entries) queryAt(client, key, data);
  const stale = () =>
    entries.flatMap(([name, key]) => (client.getQueryState(key)?.isInvalidated ? [name] : []));
  return { client, stale };
}

test("bulk lookup invalidation checks changed IDs once per filter across cached pages", async () => {
  const { client, stale } = seed();
  const data = page(other);
  data.lookupDependencies[0]!.recordIds = Array.from({ length: 100 }, (_, i) => `other-${i}`);
  const key = [...queryKeys.tables("org"), "rows", { tableId: "source", cursor: "last" }];
  queryAt(client, key, data);
  const recordIds = [...Array.from({ length: 49 }, (_, i) => `changed-${i}`), changed];
  const reads = countArrayReads(recordIds);
  await invalidateTargets(client, tableLookupTargets("org", { tableId: targetTable, recordIds }));
  expect(stale()).toEqual(["linked", "locked"]);
  expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  expect(reads()).toBeLessThanOrEqual(4 * recordIds.length);
});

test("lookup invalidation follows changed non-title target cells, including unavailable references, without touching other rows", async () => {
  const { client, stale } = seed();
  await invalidateTargets(
    client,
    recordTargets("org", {
      entityType: "table",
      entityId: targetTable,
      location: null,
      aspects: ["rows", "activity"],
      rowIds: [changed],
    }),
  );
  expect(stale()).toEqual(["linked", "locked"]);
});

test("target schema and retirement changes refresh dependent lookup pages and details, not unrelated tables", async () => {
  const { client, stale } = seed();
  await invalidateTargets(
    client,
    recordTargets("org", {
      entityType: "table",
      entityId: targetTable,
      location: null,
      aspects: ["detail"],
    }),
  );
  expect(stale()).toEqual(["linked", "locked", "other-row"]);
});

test("offline target writes refresh dependent lookups without waiting for realtime", async () => {
  const { client, stale } = seed();
  await invalidateRowWrite(client, "org", targetTable, {
    rowIds: [changed],
    countChanged: false,
    live: false,
  });
  expect(stale()).toEqual(["linked", "locked"]);
});

test("app enable and disable hints refresh lookup reads, including blank unavailable targets, not plain table pages", async () => {
  const { client, stale } = seed();
  const event = testChange({ domain: "organization" });
  await invalidateTargets(client, changePolicy(event).targets(event, "user"));
  expect(stale()).toEqual(["linked", "locked", "other-row"]);
});

test("an access hint removes a previously visible lookup value while retaining the locked dependency", async () => {
  const client = testQueryClient();
  const key = [...queryKeys.tables("org"), "rows", { tableId: "source" }];
  const unavailable = page(changed, null);
  unavailable.rows[0]!.values = { [lookup]: "" };
  let reads = 0;
  const read = async () => {
    reads++;
    return unavailable;
  };
  const observer = new QueryObserver(client, {
    queryKey: key,
    initialData: page(changed),
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await cache.receive(testChange({ domain: "access" }));
    expect(reads).toBe(1);
    expect(observer.getCurrentResult().data?.rows[0]?.values).toEqual({ [lookup]: "" });
    expect(observer.getCurrentResult().data?.lookupDependencies[0]?.recordIds).toEqual([changed]);
  } finally {
    cache.dispose();
    stop();
  }
});

test("native target field retirement refreshes only lookups of that object type", async () => {
  const { client, stale } = seed();
  const native: TableColumn[] = [
    { id: reference, name: "Contact", type: "record", types: ["contact"], multiple: false },
    columns[1]!,
  ];
  queryAt(client, [...queryKeys.tables("org"), "rows", { tableId: "contacts" }], {
    rows: [],
    lookupDependencies: lookupDependencies(native, []),
  });
  const event = testChange({ domain: "records", availabilityObject: "contact" });
  await invalidateTargets(client, changePolicy(event).targets(event, "user"));
  expect(stale()).toEqual([]);
  expect(
    client.getQueryState([...queryKeys.tables("org"), "rows", { tableId: "contacts" }])
      ?.isInvalidated,
  ).toBe(true);
});

test("native non-title changes refresh lookup-only projections through their hidden target IDs", async () => {
  const { client, stale } = seed();
  const contactId = crypto.randomUUID();
  const key = [...queryKeys.tables("org"), "rows", { tableId: "native-source" }];
  queryAt(client, key, {
    rows: [],
    lookupDependencies: [{ entityTypes: ["contact"], recordIds: [contactId] }],
  });
  await invalidateTargets(
    client,
    recordTargets("org", {
      entityType: "contact",
      entityId: contactId,
      location: null,
      aspects: ["detail"],
    }),
  );
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(stale()).toEqual([]);
});

test("live writes to lookup source rows refetch their derived values instead of replacing them with untracked rows", async () => {
  const { client } = seed();
  await invalidateRowWrite(client, "org", "source", {
    rowIds: ["source-row"],
    countChanged: false,
    live: true,
    written: page(changed).rows,
  });
  const key = tableRowsQueryOptions("org", {
    tableId: "source",
    columnIds: [lookup],
    filters: [],
    sort: null,
    limit: 20,
  }).queryKey;
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  expect(client.getQueryData(key)?.lookupDependencies).toEqual(page(changed).lookupDependencies);
});

test("lookups sharing a source read each reference cell once, including locked targets", () => {
  const schema: TableColumn[] = [
    ...columns,
    {
      id: "date",
      name: "Date",
      type: "lookup",
      referenceFieldId: reference,
      targetFieldId: "date",
    },
  ];
  let reads = 0;
  const rows = Array.from({ length: 20 }, (_, index) => ({
    values: {
      get [reference]() {
        reads++;
        return values(index ? other : changed, null)[reference]!;
      },
    },
  }));
  const dependencies = lookupDependencies(schema, rows);
  expect(dependencies[0]?.recordIds).toEqual([changed, other]);
  expect(reads).toBe(rows.length);
  expect(dependencies).toHaveLength(1);
});

test("lookup dependency tracking excludes retired lookups and lookups outside the projection", async () => {
  expect(
    lookupDependenciesFromReferences(lookupReferences(columns, new Set([reference])), [
      { values: values(changed) },
    ]),
  ).toEqual([]);
  expect(
    lookupDependencies(
      columns.map((column) => (column.type === "lookup" ? { ...column, retired: true } : column)),
      [{ values: values(changed) }],
    ),
  ).toEqual([]);
  const { client, stale } = seed();
  await invalidateTargets(client, tableLookupTargets("org", { tableId: "unrelated" }));
  expect(stale()).toEqual([]);
});
