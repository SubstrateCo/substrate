import {
  columnPinningFeature,
  createPaginatedRowModel,
  createSortedRowModel,
  createTableHook,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";

import { DateTimeCell } from "./columns/date-time-cell";
import { NumberCell } from "./columns/number-cell";
import { SortHeader } from "./columns/sort-header";
// oxlint-disable-next-line no-restricted-imports -- Share only the width type; raw table rendering stays in AppTable.
import type { TableColumnWidth } from "@/components/ui/table";

export type AppColumnMeta = {
  align?: "start" | "end";
  width?: TableColumnWidth;
  hideBelow?: "@3xl" | "@4xl";
  controls?: boolean;
};

const features = tableFeatures({
  columnPinningFeature,
  rowSortingFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic, text: sortFn_text },
  columnMeta: metaHelper<AppColumnMeta>(),
});

export const { useAppTable, createAppColumnHelper, useCellContext, useHeaderContext } =
  createTableHook({
    features,
    cellComponents: { DateTimeCell, NumberCell },
    headerComponents: { SortHeader },
  });

export type AppTableInstance<TData extends RowData> = ReturnType<typeof useAppTable<TData>>;

export type AppColumnDef<TData extends RowData> = ColumnDef<typeof features, TData, any>;
