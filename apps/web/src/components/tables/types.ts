import type { getTable, getTablePeople, queryTableRows } from "@/api/tables/requests";

export type TableActor = Awaited<ReturnType<typeof getTablePeople>>[number];
/** A table with the people who can be assigned in it, from two reads. */
export type TableDetail = Awaited<ReturnType<typeof getTable>> & { actors: TableActor[] };
export type DataRow = Awaited<ReturnType<typeof queryTableRows>>["rows"][number];
