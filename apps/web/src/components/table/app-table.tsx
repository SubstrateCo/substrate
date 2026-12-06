import {
  functionalUpdate,
  type ColumnPinningPosition,
  type RowData,
  type SortingState,
} from "@tanstack/react-table";

import { useMemo, useRef, useState, type ReactNode } from "react";

import { ContentNotice } from "../feedback/content-notice";
import { ErrorState } from "../feedback/states/error-state";
import { SkeletonText } from "../feedback/states/skeleton-text";
import { Pager, type PagerProps } from "./pagination/table-pagination";
import {
  createAppColumnHelper,
  useAppTable,
  type AppColumnDef,
  type AppColumnMeta,
  type AppTableInstance,
} from "./table";
import { useFitRows } from "./use-fit-rows";
import { RowActions } from "@/components/layout/actions/row-actions";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useDelayedLoading } from "@/hooks/timing/use-delayed-loading";
import { cn } from "cn";
import type { LucideIcon } from "lucide-react";

export const tableLink = "block truncate font-medium underline-offset-4 hover:underline";

function columnData(
  column: {
    columnDef: { meta?: AppColumnMeta };
    getIsPinned: () => ColumnPinningPosition;
  },
  head = false,
) {
  const meta = column.columnDef.meta;
  let width: AppColumnMeta["width"] | "w-px" | "w-full" = meta?.width;
  if (width === "fit") width = "w-px";
  if (width === "fill") width = "w-full";
  return {
    "data-align": meta?.align,
    "data-hide-below": meta?.hideBelow?.slice(1),
    "data-controls": meta?.controls && !head ? "" : undefined,
    className: cn(
      head && width,
      column.getIsPinned() === "end" && "sticky end-0 z-10 border-s bg-background",
    ),
  };
}

export type AppTablePagination =
  | { mode: "client"; pageSize?: number }
  /** `data` is one page that the server returned. */
  | {
      mode: "server";
      pageIndex: number;
      pageSize: number;
      hasNextPage: boolean;
      /** A known total shows numbered pages; without it the pager shows "Page N". */
      rowCount?: number;
      onPageChange: (pageIndex: number) => void;
      /** If provided, the data source sorts the entire collection before returning this page. */
      sorting?: { value: SortingState; onChange: (next: SortingState) => void };
      pageSizeOptions?: number[];
      onPageSizeChange?: (pageSize: number) => void;
      /**
       * Reports how many rows fit in the results area, so the caller can load pages that never
       * scroll. The pager then stays shown while there are rows, to keep that area's height.
       */
      onFitPageSize?: (pageSize: number) => void;
    };

type AppTableEmpty = {
  title: string;
  description?: string;
  icon: LucideIcon;
  action?: ReactNode;
  variant?: "pane" | "compact";
};

type AppTableProps<TData extends RowData> = {
  name: string;
  layout?: "default" | "ledger";
  pageSummary?: string;
  /**
   * Columns take `meta.width`, and long text truncates. Use `fit` for content-sized columns
   * and `fill` for the remaining space; otherwise the table layout is fixed.
   */
  columns: AppColumnDef<TData>[];
  data: TData[];
  getRowId: (row: TData) => string;
  pagination?: AppTablePagination;
  /** The first load: the header and skeleton rows, shown after a short delay. */
  loading?: boolean;
  loadingMessage?: string;
  /** A later page is loading: the pager is disabled. */
  fetching?: boolean;
  error?: Error | null;
  onRetry?: () => void;
  errorTitle?: string;
  empty: AppTableEmpty;
  /**
   * Icon row actions (`RowAction`). They add a trailing column and show on hover or focus. The
   * column is `w-20` (one action); pass `w-24` for two and `w-28` for three.
   */
  rowActions?: {
    label: (row: TData) => string;
    render: (row: TData) => ReactNode;
    width?: AppColumnMeta["width"];
    pinned?: boolean;
  };
  selectedRowId?: string | null;
  onRowClick?: (row: TData) => void;
  renderMobileRow?: (row: TData) => ReactNode;
  mobileSkeleton?: ReactNode;
};

const defaultLoadingMessage = "Loading";
const defaultErrorTitle = "Couldn’t load results";

export function AppTable<TData extends RowData>({
  name,
  layout = "default",
  pageSummary,
  columns,
  data,
  getRowId,
  pagination = { mode: "client" },
  loading = false,
  loadingMessage = defaultLoadingMessage,
  fetching = false,
  error,
  onRetry,
  errorTitle = defaultErrorTitle,
  empty,
  rowActions,
  selectedRowId,
  onRowClick,
  renderMobileRow,
  mobileSkeleton,
}: AppTableProps<TData>) {
  const table = usePagedTable({ columns, data, getRowId, pagination, rowActions });
  const rows = table.getRowModel().rows;
  const pager = pagerProps(table, name, pagination, fetching || loading, !rows.length && !loading);
  const parts = tableParts({ hasRows: rows.length > 0, loading, error, pager, renderMobileRow });
  const showLoading = useDelayedLoading(parts.initialLoading);
  const paginated = pagination.mode === "server" || table.getPageCount() > 1;
  const results = useRef<HTMLDivElement>(null);
  useFitRows(results, pagination.mode === "server" ? pagination.onFitPageSize : undefined);
  return (
    <table.AppTable>
      <div
        className={cn(
          "@container min-w-0",
          layout === "ledger" ? "flex min-h-0 flex-col gap-2" : "space-y-3",
          paginated &&
            (parts.framed || parts.pager) &&
            "flex min-h-64 flex-1 flex-col gap-3 space-y-0",
          !parts.framed && !parts.pager && "flex flex-1 flex-col space-y-0",
          parts.initialLoading && !showLoading && "invisible",
        )}
      >
        {parts.announceLoading && (
          <span role="status" className="sr-only">
            {loadingMessage}
          </span>
        )}
        {parts.inlineError && <ErrorState variant="compact" title={errorTitle} onRetry={onRetry} />}
        <div
          ref={results}
          data-slot="table-results"
          role={paginated ? "region" : undefined}
          aria-label={paginated ? `${name} results` : undefined}
          tabIndex={paginated ? 0 : undefined}
          className={cn(
            "min-w-0",
            !parts.framed && "flex flex-1 flex-col",
            paginated && "min-h-0 flex-1 overflow-auto",
            paginated && parts.framed && "scrollbar-gutter-stable",
          )}
        >
          {parts.renderMobileRow && (
            <MobileTableRows
              name={name}
              rows={rows}
              renderRow={parts.renderMobileRow}
              loading={parts.initialLoading}
              skeleton={mobileSkeleton}
            />
          )}
          {parts.framed ? (
            <AppTableFrame
              table={table}
              name={name}
              layout={layout}
              loading={loading}
              initialLoading={parts.initialLoading}
              desktopOnly={!!parts.renderMobileRow}
              selectedRowId={selectedRowId}
              onRowClick={onRowClick}
            />
          ) : (
            <AppTableNotice error={error} errorTitle={errorTitle} onRetry={onRetry} empty={empty} />
          )}
        </div>
        {parts.pager && <Pager {...parts.pager} summary={pageSummary} />}
      </div>
    </table.AppTable>
  );
}

const ariaSort = { asc: "ascending", desc: "descending", none: "none" } as const;

function tableParts<MobileRow>({
  hasRows,
  loading,
  error,
  pager,
  renderMobileRow,
}: {
  hasRows: boolean;
  loading: boolean;
  error?: Error | null;
  pager?: PagerProps;
  renderMobileRow?: MobileRow;
}) {
  const initialLoading = loading && !hasRows && !error;
  return {
    hasRows,
    initialLoading,
    framed: hasRows || initialLoading,
    announceLoading: loading && (hasRows || initialLoading),
    inlineError: !!error && hasRows,
    pager,
    renderMobileRow: hasRows || initialLoading ? renderMobileRow : undefined,
  };
}

function AppTableNotice({
  error,
  errorTitle,
  onRetry,
  empty,
}: {
  error?: Error | null;
  errorTitle: string;
  onRetry?: () => void;
  empty: AppTableEmpty;
}) {
  if (error) return <ErrorState title={errorTitle} onRetry={onRetry} />;
  return <ContentNotice {...empty} />;
}

function usePagedTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  pagination,
  rowActions,
}: Pick<AppTableProps<TData>, "columns" | "data" | "getRowId" | "rowActions"> & {
  pagination: AppTablePagination;
}) {
  const server = pagination.mode === "server";
  const sorting = server ? pagination.sorting : undefined;
  const [clientPage, setClientPage] = useState({
    pageIndex: 0,
    pageSize: pagination.pageSize ?? 25,
  });
  const allColumns = useMemo(() => withRowActions(columns, rowActions), [columns, rowActions]);
  const table = useAppTable({
    columns: allColumns,
    data,
    getRowId,
    autoResetPageIndex: false,
    manualPagination: server,
    enableSorting: !server || Boolean(sorting),
    ...(sorting && {
      manualSorting: true,
      enableMultiSort: false,
      enableSortingRemoval: false,
      onSortingChange: (update) => sorting.onChange(functionalUpdate(update, sorting.value)),
    }),
    state: {
      columnPinning: { start: [], end: rowActions?.pinned ? [rowActionsColumn] : [] },
      ...(sorting && { sorting: sorting.value }),
      pagination: server
        ? { pageIndex: pagination.pageIndex, pageSize: pagination.pageSize }
        : clientPage,
    },
    onPaginationChange: server ? undefined : setClientPage,
  });
  const lastPage = Math.max(0, table.getPageCount() - 1);
  if (!server && clientPage.pageIndex > lastPage)
    setClientPage({ ...clientPage, pageIndex: lastPage });
  return table;
}

function AppTableFrame<TData extends RowData>({
  table,
  name,
  layout,
  loading,
  initialLoading,
  desktopOnly,
  selectedRowId,
  onRowClick,
}: {
  table: AppTableInstance<TData>;
  name: string;
  layout: NonNullable<AppTableProps<TData>["layout"]>;
  loading: boolean;
  initialLoading: boolean;
  desktopOnly: boolean;
  selectedRowId?: string | null;
  onRowClick?: (row: TData) => void;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-xl border",
        layout === "ledger" && "flex min-h-0 overflow-hidden rounded-lg bg-card",
        desktopOnly && "hidden @min-[40rem]:block",
      )}
    >
      <Table
        aria-label={name}
        aria-busy={loading}
        layout={layout}
        className={cn(
          "min-w-xl",
          table.getAllLeafColumns().some((column) => column.columnDef.meta?.width === "fit")
            ? "table-auto"
            : "table-fixed",
        )}
      >
        <AppTableHeader table={table} loading={initialLoading} />
        <TableBody>
          {initialLoading ? (
            <SkeletonRows table={table} />
          ) : (
            <AppTableRows table={table} selectedRowId={selectedRowId} onRowClick={onRowClick} />
          )}
        </TableBody>
      </Table>
    </div>
  );
}

function AppTableRows<TData extends RowData>({
  table,
  selectedRowId,
  onRowClick,
}: {
  table: AppTableInstance<TData>;
  selectedRowId?: string | null;
  onRowClick?: (row: TData) => void;
}) {
  return table.getRowModel().rows.map((row) => (
    <TableRow
      key={row.id}
      className={cn("group/row", onRowClick && "cursor-pointer")}
      data-state={row.id === selectedRowId ? "selected" : undefined}
      onClick={onRowClick && (() => onRowClick(row.original))}
    >
      {[
        ...row.getStartVisibleCells(),
        ...row.getCenterVisibleCells(),
        ...row.getEndVisibleCells(),
      ].map((cell) => (
        <TableCell key={cell.id} {...columnData(cell.column)}>
          <table.AppCell cell={cell}>{(boundCell) => <boundCell.FlexRender />}</table.AppCell>
        </TableCell>
      ))}
    </TableRow>
  ));
}

const rowActionsColumn = "rowActions";

function withRowActions<TData extends RowData>(
  columns: AppColumnDef<TData>[],
  rowActions: AppTableProps<TData>["rowActions"],
): AppColumnDef<TData>[] {
  if (!rowActions) return columns;
  const column = createAppColumnHelper<TData>();
  return [
    ...columns,
    column.display({
      id: rowActionsColumn,
      header: () => <span className="sr-only">Actions</span>,
      meta: {
        align: "end",
        controls: true,
        width: rowActions.width ?? "w-20",
      },
      cell: ({ row, column }) => (
        <RowActions
          label={rowActions.label(row.original)}
          className={cn("justify-end", column.getIsPinned() && "opacity-100")}
        >
          {rowActions.render(row.original)}
        </RowActions>
      ),
    }),
  ];
}

function pagerProps<TData extends RowData>(
  table: AppTableInstance<TData>,
  name: string,
  pagination: AppTablePagination,
  fetching: boolean,
  empty: boolean,
): PagerProps | undefined {
  if (pagination.mode === "client") {
    if (table.getPageCount() <= 1) return undefined;
    return {
      name,
      pageIndex: table.state.pagination.pageIndex,
      pageCount: table.getPageCount(),
      canPrevious: table.getCanPreviousPage(),
      canNext: table.getCanNextPage(),
      onPageChange: (pageIndex) => table.setPageIndex(pageIndex),
    };
  }
  const { pageIndex, pageSize, hasNextPage, rowCount } = pagination;
  const sized = pagination.pageSizeOptions || pagination.onFitPageSize;
  if (pageIndex === 0 && !hasNextPage && (!sized || empty)) return undefined;
  return {
    name,
    pageIndex,
    pageCount: rowCount === undefined ? -1 : Math.ceil(rowCount / pageSize),
    canPrevious: pageIndex > 0,
    canNext: hasNextPage,
    onPageChange: pagination.onPageChange,
    disabled: fetching,
    pageSize,
    pageSizeOptions: pagination.pageSizeOptions,
    onPageSizeChange: pagination.onPageSizeChange,
  };
}

function AppTableHeader<TData extends RowData>({
  table,
  loading,
}: {
  table: AppTableInstance<TData>;
  loading: boolean;
}) {
  return (
    <TableHeader>
      {table.getHeaderGroups().map((group) => (
        <TableRow key={group.id}>
          {group.headers.map((header) => {
            const canSort = header.column.getCanSort();
            const sorting = header.column.getIsSorted();
            return (
              <TableHead
                key={header.id}
                colSpan={header.colSpan}
                {...columnData(header.column, true)}
                aria-sort={canSort ? ariaSort[sorting || "none"] : undefined}
              >
                {!header.isPlaceholder &&
                  (canSort ? (
                    <table.AppHeader header={header}>
                      {(boundHeader) => <boundHeader.SortHeader disabled={loading} />}
                    </table.AppHeader>
                  ) : (
                    <table.FlexRender header={header} />
                  ))}
              </TableHead>
            );
          })}
        </TableRow>
      ))}
    </TableHeader>
  );
}

function SkeletonRows<TData extends RowData>({ table }: { table: AppTableInstance<TData> }) {
  return Array.from({ length: 3 }, (_, index) => (
    <TableRow key={index} aria-hidden="true">
      {[
        ...table.getStartVisibleLeafColumns(),
        ...table.getCenterVisibleLeafColumns(),
        ...table.getEndVisibleLeafColumns(),
      ].map((column) => (
        <TableCell key={column.id} {...columnData(column)} data-controls={undefined}>
          {column.id !== rowActionsColumn && <SkeletonText width="70%" />}
        </TableCell>
      ))}
    </TableRow>
  ));
}

function MobileTableRows<TData extends RowData>({
  name,
  rows,
  renderRow,
  loading,
  skeleton,
}: {
  name: string;
  rows: { id: string; original: TData }[];
  renderRow: (row: TData) => ReactNode;
  loading: boolean;
  skeleton?: ReactNode;
}) {
  return (
    <ul aria-label={name} className="space-y-3 @min-[40rem]:hidden">
      {loading
        ? Array.from({ length: 3 }, (_, index) => (
            <li
              key={index}
              aria-hidden="true"
              className="group/row min-w-0 space-y-3 rounded-lg border p-3"
            >
              {skeleton ?? (
                <div className="flex h-lh items-center">
                  <SkeletonText width="70%" />
                </div>
              )}
            </li>
          ))
        : rows.map((row) => (
            <li key={row.id} className="group/row min-w-0 space-y-3 rounded-lg border p-3">
              {renderRow(row.original)}
            </li>
          ))}
    </ul>
  );
}
