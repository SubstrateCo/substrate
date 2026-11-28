import type { JsonValue } from "@substrate/contracts/harness-runtime";
import type { InterfaceComponentProps } from "@substrate/contracts/interfaces/catalog";

import { useMemo } from "react";

import { formatValue } from "./format";
import type { CatalogProps } from "./types";
import { AppTable, createAppColumnHelper } from "@/components/table";
import { Rows3 } from "lucide-react";
import { z } from "zod";

type Column = InterfaceComponentProps<"DataTable">["columns"][number];
type DataRow = { id: string; values: Record<string, JsonValue> };

const helper = createAppColumnHelper<DataRow>();
const numeric = new Set(["number", "currency", "percent"]);
const rowId = z.object({ id: z.string() });

function dataColumns(columns: Column[]) {
  return helper.columns(
    columns.map((column) =>
      helper.accessor((row) => row.values[column.key], {
        id: column.key,
        header: column.label,
        enableSorting: false,
        meta: { align: numeric.has(column.format ?? "text") ? "end" : "start" },
        cell: ({ getValue }) =>
          formatValue(getValue(), column.format, { currency: column.currency }),
      }),
    ),
  );
}

export function DataTableView({ element }: CatalogProps<"DataTable">) {
  const { columns, rows, emptyText } = element.props;
  const definitions = useMemo(() => dataColumns(columns), [columns]);
  const data = useMemo(
    () =>
      rows.map((values, index) => {
        const named = rowId.safeParse(values);
        return { id: named.success ? named.data.id : String(index), values };
      }),
    [rows],
  );
  return (
    <AppTable
      name="interface rows"
      columns={definitions}
      data={data}
      getRowId={(row) => row.id}
      empty={{
        icon: Rows3,
        title: emptyText ?? "Nothing to show",
        description: "",
        variant: "compact",
      }}
    />
  );
}
