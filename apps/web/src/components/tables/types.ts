import type { getTable, queryTableRows } from "@/api/tables/requests";

export type TableDetail = Awaited<ReturnType<typeof getTable>>;
export type DataRow = Awaited<ReturnType<typeof queryTableRows>>["rows"][number];
export type TableActor = TableDetail["actors"][number];
