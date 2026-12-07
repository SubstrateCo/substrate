import { readResult } from "@substrate/contracts/http-result";
import type { QueryRows, TablesWrite } from "@substrate/contracts/tables/input";

import { api } from "@/api/client";

type Init = { signal?: AbortSignal };
type Workspace = { organizationId: string };
const init = ({ signal }: Init) => ({ init: { signal } });

export const tableRequests = {
  list: (data: Workspace, options: Init = {}) =>
    readResult(api.tables.$get({ query: data }, init(options))),
  table: (data: Workspace & { tableId: string }, options: Init = {}) =>
    readResult(api.tables.table.$get({ query: data }, init(options))),
  /** The people who can be assigned in a table's actor cells, and who it can be shared with. */
  people: (data: Workspace & { tableEntityId: string }, options: Init = {}) =>
    readResult(api.tables.people.$get({ query: data }, init(options))),
  row: (data: Workspace & { rowId: string }, options: Init = {}) =>
    readResult(api.tables.row.$get({ query: data }, init(options))),
  rows: (data: Workspace & QueryRows, options: Init = {}) =>
    readResult(api.tables.query.$post({ json: data }, init(options))),
  mutate: (data: TablesWrite) => readResult(api.tables.mutations.$post({ json: data })),
};

export type TableSummary = Awaited<ReturnType<typeof tableRequests.list>>[number];
export type TableDetail = Awaited<ReturnType<typeof tableRequests.table>>["table"];
export type TableActor = Awaited<ReturnType<typeof tableRequests.people>>[number];
export type DataRow = Awaited<ReturnType<typeof tableRequests.rows>>["rows"][number];
export type TableRow = Awaited<ReturnType<typeof tableRequests.row>>;
