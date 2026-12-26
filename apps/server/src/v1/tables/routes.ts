import {
  tableRequest,
  archiveTable,
  tableRowRequest,
  tablePeopleRequest,
  tablesMutation,
  tablesQuery,
} from "@substrate/contracts/tables/input";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { mutateTables } from "./service";
import { Hono } from "hono";

export function createTablesRoutes(ep: Endpoints) {
  return new Hono()
    .post(
      "/archive",
      ...ep.workspaceWrite("json", archiveTable, (s, input) =>
        s.repositories.tables.archive(input.tableId, input.archived),
      ),
    )
    .get("/", ...ep.workspace("query", workspaceInput, (s) => s.repositories.tables.list()))
    .get(
      "/relationships",
      ...ep.workspace("query", workspaceInput, (s) => s.repositories.tables.relationships()),
    )
    .get(
      "/table",
      ...ep.workspace("query", tableRequest, async (s, input) => ({
        table: await s.repositories.tables.get(input.tableId),
      })),
    )
    .get(
      "/people",
      ...ep.workspace("query", tablePeopleRequest, (s, input) =>
        s.repositories.tables.availableActors(input.tableEntityId),
      ),
    )
    .get(
      "/row",
      ...ep.workspace("query", tableRowRequest, (s, input) =>
        s.repositories.tables.row(input.rowId),
      ),
    )
    .post(
      "/query",
      ...ep.workspace("json", tablesQuery, (s, input) =>
        s.repositories.tables.query({
          tableId: input.tableId,
          filters: input.filters,
          ruleId: input.ruleId,
          sort: input.sort,
          cursor: input.cursor,
          limit: input.limit,
          columnIds: input.columnIds,
        }),
      ),
    )
    .post("/mutations", ...ep.workspaceWrite("json", tablesMutation, mutateTables));
}
