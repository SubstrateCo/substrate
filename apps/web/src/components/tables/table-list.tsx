import { Link } from "@tanstack/react-router";

import { useMemo } from "react";

import { AppTable, createAppColumnHelper, tableLink as linkClass } from "@/components/table";
import { Button } from "@/components/ui/button";
import { tableLink } from "@/lib/navigation/record-links";
import { Plus, Table2 } from "lucide-react";

export type TableListRow = { entityId: string; name: string; rowCount: number };

const column = createAppColumnHelper<TableListRow>();

function listColumns(organizationId: string) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      cell: ({ row }) => (
        <Link
          {...tableLink(organizationId, row.original.entityId)}
          className={linkClass}
          title={row.original.name}
        >
          {row.original.name}
        </Link>
      ),
    }),
    column.accessor("rowCount", {
      header: "Rows",
      cell: ({ getValue }) => getValue().toLocaleString(),
      meta: { align: "end", width: "w-28" },
    }),
  ]);
}

export function TableList({
  organizationId,
  tables,
  loading,
  error,
  onRetry,
  onCreate,
}: {
  organizationId: string;
  tables: TableListRow[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onCreate: () => void;
}) {
  const columns = useMemo(() => listColumns(organizationId), [organizationId]);
  return (
    <AppTable
      name="Tables"
      columns={columns}
      data={tables}
      getRowId={(table) => table.entityId}
      loading={loading}
      loadingMessage="Loading tables"
      error={error}
      onRetry={onRetry}
      errorTitle="Could not load tables"
      empty={{
        icon: Table2,
        title: "No tables yet",
        description: "Create a table, add optional columns, and start with any blank row.",
        action: (
          <Button onClick={onCreate}>
            <Plus aria-hidden="true" />
            New table
          </Button>
        ),
      }}
    />
  );
}
