import { api, get, jsonRequest } from "../client";

export const listTables = get(api.tables.$get);
export const tableRelationships = get(api.tables.relationships.$get);
export const getTable = get(api.tables.table.$get);
export const getTablePeople = get(api.tables.people.$get);
export const getTableRow = get(api.tables.row.$get);
export const queryTableRows = jsonRequest(api.tables.query.$post);
export const mutateTables = jsonRequest(api.tables.mutations.$post);
export const archiveTable = jsonRequest(api.tables.archive.$post);
