import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { queryAt, testQueryClient } from "../test-support";
import { tableRowCache, tableRowsCache, tableQueryOptions, tableRowsQueryOptions } from "./options";
import * as requests from "@/api/tables/requests";
import { expect, spyOn, test } from "bun:test";

test("lookup-only projections retain hidden reference dependencies without exposing hidden cells", async () => {
  const client = testQueryClient();
  const tableId = "00000000-0000-4000-8000-000000000001";
  const referenceId = "00000000-0000-4000-8000-000000000002";
  const lookupId = "00000000-0000-4000-8000-000000000003";
  const targetId = "00000000-0000-4000-8000-000000000004";
  const targetTableId = "00000000-0000-4000-8000-000000000005";
  let referenceResolutions = 0;
  client.setQueryData(tableQueryOptions("org", tableId).queryKey, {
    table: {
      entityId: tableId,
      organizationId: "org",
      entityType: "table",
      name: "Source",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      schemaVersion: 1,
      rowCount: 1,
      primaryColumnId: null,
      members: [],
      level: "owner",
      views: [],
      archived: false,
      columns: [
        {
          id: referenceId,
          name: "Link",
          type: "record",
          types: ["table_row"],
          targetTableId,
          multiple: false,
        },
        {
          id: lookupId,
          name: "Amount",
          type: "lookup",
          get referenceFieldId() {
            referenceResolutions++;
            return referenceId;
          },
          targetFieldId: "amount",
        },
      ],
    },
  });
  const reads = spyOn(requests, "queryTableRows").mockResolvedValue({
    schemaVersion: 1,
    nextCursor: null,
    rows: [
      {
        entityId: "row",
        tableEntityId: tableId,
        title: "Row",
        version: 1,
        values: {
          [referenceId]: [{ entityType: "table_row", entityId: targetId, title: null }],
          [lookupId]: "",
        },
      },
    ],
  });
  try {
    const result = await client.query(
      tableRowsQueryOptions("org", {
        tableId,
        columnIds: [lookupId],
        filters: [],
        sort: null,
        limit: 20,
      }),
    );
    expect(reads.mock.calls[0]?.[0].data.columnIds).toEqual([lookupId, referenceId]);
    expect(result.rows[0]?.values).toEqual({ [lookupId]: "" });
    expect(result.lookupDependencies).toEqual([
      {
        tableId: targetTableId,
        entityTypes: ["table_row"],
        recordIds: [targetId],
      },
    ]);
    expect(referenceResolutions).toBe(1);
  } finally {
    reads.mockRestore();
  }
});

test("table row details and row pages read their own cached data only", () => {
  const client = new QueryClient();
  const row = queryAt(client, [...queryKeys.tables("org"), "row", "row"], {
    tableEntityId: "table",
  });
  const rows = queryAt(client, [...queryKeys.tables("other"), "rows", { tableId: "table" }], {
    rows: [{ entityId: "row" }],
  });
  expect(tableRowCache.read(row)?.tableEntityId).toBe("table");
  expect(tableRowsCache.read(rows)?.rows.map((item) => item.entityId)).toEqual(["row"]);
  expect(tableRowCache.read(rows)).toBeUndefined();
  expect(tableRowsCache.read(row)).toBeUndefined();
  expect(tableRowCache.read(queryAt(client, [...queryKeys.tables("org"), "row", "new"]))).toBe(
    undefined,
  );
});
