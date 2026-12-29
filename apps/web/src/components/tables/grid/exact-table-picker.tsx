import type { RecordReference, TableColumn } from "@substrate/contracts/tables/input";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { tableFilterFields, toTableFilters } from "../filters";
import { referenceLabel } from "./cell-value";
import { useCursorPages } from "@/components/data-table";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ErrorState } from "@/components/feedback/states/error-state";
import { FilterBar, type FilterValue } from "@/components/filters";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { tableQueryOptions, tableRowsQueryOptions } from "@/queries/tables/options";
import { X } from "lucide-react";

/** Read candidates from the target table, never from workspace-wide search. */
export function ExactTablePicker({
  tableId,
  column,
  value,
  current,
  onChange,
}: {
  tableId: string;
  column: Extract<TableColumn, { type: "record" }>;
  value: string[];
  current: RecordReference[];
  onChange: (value: string[]) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const table = useQuery(tableQueryOptions(organizationId, tableId));
  const pages = useCursorPages<string>();
  const [filters, setFilters] = useState<FilterValue>({});
  const [known, setKnown] = useState(
    () => new Map(current.map((reference) => [reference.entityId, reference])),
  );
  const columns = table.data?.table.columns ?? [];
  const rows = useQuery({
    ...tableRowsQueryOptions(organizationId, {
      tableId,
      filters: toTableFilters(columns, filters),
      sort: null,
      columnIds: [],
      cursor: pages.cursor,
      limit: 20,
    }),
    enabled: Boolean(table.data),
  });
  const pager = pages.pager("target table rows", rows.data?.nextCursor, rows.isFetching);
  const selectedIds = rows.data?.rows.length && value.length ? new Set(value) : null;
  return (
    <div className="grid min-w-0 gap-3">
      <Label>{column.name}</Label>
      {value.length > 0 && (
        <ul aria-label={`Chosen ${column.name}`} className="grid gap-1">
          {value.map((id) => (
            <li key={id} className="flex min-w-0 items-center justify-between gap-2">
              <span className="truncate">
                {known.has(id) ? referenceLabel(known.get(id)!) : "Unavailable row"}
              </span>
              <IconAction
                label="Remove selected row"
                onClick={() => onChange(value.filter((item) => item !== id))}
              >
                <X aria-hidden="true" />
              </IconAction>
            </li>
          ))}
        </ul>
      )}
      <FilterBar
        fields={tableFilterFields(
          columns.filter((field) => field.type !== "actor"),
          [],
        )}
        value={filters}
        onValueChange={(next) => {
          setFilters(next);
          pages.reset();
        }}
      />
      {(table.error || rows.error) && (
        <ErrorState
          variant="inline"
          title="Could not load rows"
          onRetry={() => {
            void table.refetch();
            void rows.refetch();
          }}
        />
      )}
      {!table.error && !rows.error && (table.isPending || rows.isPending) && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading rows…
        </p>
      )}
      {!table.error && !rows.error && table.data && rows.data && (
        <ul
          aria-label={`Rows in ${table.data.table.name}`}
          className="grid max-h-64 gap-1 overflow-y-auto"
        >
          {rows.data.rows.length === 0 && (
            <li className="text-sm text-muted-foreground">No matching rows.</li>
          )}
          {rows.data.rows.map((row) => (
            <li key={row.entityId} className="min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={rows.isFetching || selectedIds?.has(row.entityId)}
                onClick={() => {
                  setKnown(
                    new Map(known).set(row.entityId, {
                      entityId: row.entityId,
                      entityType: "table_row",
                      title: row.title,
                    }),
                  );
                  onChange(column.multiple ? [...value, row.entityId] : [row.entityId]);
                }}
              >
                <span className="truncate">{row.title}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {pager && <Pager {...pager} />}
    </div>
  );
}
