import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { queryAt } from "../test-support";
import { tableRowCache, tableRowsCache } from "./options";
import { expect, test } from "bun:test";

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
