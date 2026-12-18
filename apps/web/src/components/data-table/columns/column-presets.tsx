import type { RowData } from "@tanstack/react-table";

import { createAppColumnHelper } from "../table";
import { toDate, type DateInput } from "@/lib/format/date";

export function dateTimeColumn<TData extends RowData>(
  accessor: (row: TData) => DateInput | null | undefined,
  { id, header }: { id: string; header: string },
) {
  return createAppColumnHelper<TData>().accessor((row) => toDate(accessor(row))?.getTime(), {
    id,
    header,
    meta: { width: "w-44" },
    sortFn: "basic",
    sortDescFirst: false,
    sortUndefined: "last",
    cell: ({ cell }) => <cell.DateTimeCell />,
  });
}
