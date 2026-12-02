import { Link } from "@tanstack/react-router";

import { useMemo } from "react";

import type { listTables } from "@/api/tables/requests";
import { AppTable, createAppColumnHelper, tableLink as linkClass } from "@/components/table";
import { Button } from "@/components/ui/button";
import { tableLink } from "@/lib/navigation/record-links";
import { Plus, Table2 } from "lucide-react";

export type TableListRow = Pick<
  Awaited<ReturnType<typeof listTables>>[number],
  "entityId" | "name" | "rowCount"
>;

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
  onCreate,
}: {
  organizationId: string;
  tables: TableListRow[];
  loading: boolean;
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
