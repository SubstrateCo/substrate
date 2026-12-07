import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";

/** Tables and rows push onto the Tables stack, so each gets the drill-in and swipe-back. */
export const tablesHref = {
  table: (tableId: string, viewId?: string) =>
    viewId ? `/tables/table/${tableId}?viewId=${viewId}` : `/tables/table/${tableId}`,
  row: (rowId: string) => `/tables/row/${rowId}`,
};

export const openTable = (tableId: string, viewId?: string) =>
  router.push(asHref(tablesHref.table(tableId, viewId)));
export const openRow = (rowId: string) => router.push(asHref(tablesHref.row(rowId)));
