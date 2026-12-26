import type { TablesWrite } from "@substrate/contracts/tables/input";

import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { tableMutationOptions } from "./mutations";
import { tableQueryOptions, tableRowsQueryOptions, tablesQueryOptions } from "./options";
import { expect, test } from "bun:test";

const scope = { organizationId: "org", tableId: "table", requestId: "request" };
const update: TablesWrite = {
  action: "mutateRows",
  ...scope,
  expectedSchemaVersion: 3,
  mutations: [{ action: "update", rowId: "changed", expectedVersion: 2, set: { title: "new" } }],
};
const schema: TablesWrite = {
  action: "updateTable",
  ...scope,
  expectedSchemaVersion: 3,
  primaryColumnId: null,
};
const share: TablesWrite = {
  action: "shareTable",
  ...scope,
  actorEntityId: "person",
  level: "view",
};
const remove: TablesWrite = { action: "deleteTable", organizationId: "org", tableId: "table" };

const keys = {
  rows: tableRowsQueryOptions("org", { tableId: "table", filters: [], sort: null, limit: 20 })
    .queryKey,
  table: tableQueryOptions("org", "table").queryKey,
  list: tablesQueryOptions("org").queryKey,
  tableActivity: queryKeys.activity("org", "table"),
  rowActivity: queryKeys.activity("org", "changed"),
  rowLabel: [...queryKeys.recordLabels("org"), ["changed"]],
  otherTable: tableQueryOptions("org", "other").queryKey,
  otherOrganization: tableQueryOptions("other", "table").queryKey,
};

async function write(input: TablesWrite, failed: boolean, invalidated: (keyof typeof keys)[]) {
  const client = new QueryClient();
  for (const key of Object.values(keys)) client.setQueryData(key, { rows: [] });
  client.setQueryData(keys.rowLabel, []);
  const expected = new Set<string>(invalidated);
  const lost = new Error("Commit response lost");
  try {
    const observer = new MutationObserver(client, {
      ...tableMutationOptions(client, "org", "table"),
      mutationFn: async () => {
        if (failed) throw lost;
        return { tableId: "table" };
      },
    });
    if (failed)
      await observer.mutate(input).then(
        () => {
          throw new Error("Expected a lost commit response");
        },
        (error: Error) => expect(error).toBe(lost),
      );
    else await observer.mutate(input);
    for (const [name, key] of Object.entries(keys))
      expect(client.getQueryState(key)?.isInvalidated).toBe(expected.has(name));
  } finally {
    client.clear();
  }
}

test("confirmed cell edits refresh rows and changed names without refreshing table metadata", async () => {
  await write(update, false, ["rows", "tableActivity", "rowActivity", "rowLabel"]);
});

test("applying a named action refreshes row results and names but does not change the table count", async () => {
  await write(
    {
      ...update,
      mutations: [{ action: "apply", rowId: "changed", expectedVersion: 2, actionId: "action" }],
    },
    false,
    ["rows", "tableActivity", "rowActivity", "rowLabel"],
  );
});

test("a lost cell-edit response also refreshes schema and counts without losing the changed row's name", async () => {
  await write(update, true, ["rows", "table", "list", "tableActivity", "rowActivity", "rowLabel"]);
});

test("new and deleted rows refresh the overview count without invalidating table detail", async () => {
  for (const mutations of [
    [{ action: "create", values: {} }],
    [{ action: "delete", rowId: "changed", expectedVersion: 2 }],
  ] satisfies Extract<TablesWrite, { action: "mutateRows" }>["mutations"][]) {
    const deletes = mutations.some((mutation) => mutation.action === "delete");
    await write({ ...update, mutations }, false, [
      "rows",
      "list",
      "tableActivity",
      ...(deletes ? (["rowActivity", "rowLabel"] as const) : []),
    ]);
  }
});

for (const input of [schema, share]) {
  test(`${input.action} refreshes table views even if its commit response is lost`, async () => {
    for (const failed of [false, true])
      await write(input, failed, ["rows", "table", "list", "tableActivity"]);
  });
}

test("confirmed table deletion leaves refresh to the delete flow; uncertain deletion refreshes its views", async () => {
  await write(remove, false, []);
  await write(remove, true, ["rows", "table", "list", "tableActivity"]);
});
