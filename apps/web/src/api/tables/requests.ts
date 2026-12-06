import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { TablesWrite, tablesQuery } from "@substrate/contracts/tables/input";

import { api } from "../client";
import type { z } from "zod";

export const listTables = ({ data, signal }: ApiInput<{ organizationId: string }>) =>
  readResult(api.tables.$get({ query: data }, { init: { signal } }));
export const getTable = ({ data, signal }: ApiInput<{ organizationId: string; tableId: string }>) =>
  readResult(api.tables.table.$get({ query: data }, { init: { signal } }));
export const getTablePeople = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; tableEntityId: string }>) =>
  readResult(api.tables.people.$get({ query: data }, { init: { signal } }));
export const getTableRow = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; rowId: string }>) =>
  readResult(api.tables.row.$get({ query: data }, { init: { signal } }));
export const queryTableRows = ({ data, signal }: ApiInput<z.input<typeof tablesQuery>>) =>
  readResult(api.tables.query.$post({ json: data }, { init: { signal } }));
export const mutateTables = ({ data, signal }: ApiInput<TablesWrite>) =>
  readResult(api.tables.mutations.$post({ json: data }, { init: { signal } }));
