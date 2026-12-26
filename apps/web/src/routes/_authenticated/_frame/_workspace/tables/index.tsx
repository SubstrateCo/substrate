import { createFileRoute } from "@tanstack/react-router";

import { TablesWorkspace } from "@/components/tables/tables-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tables/")({
  validateSearch: z.object({
    tableId: z.uuid().optional(),
    rowId: z.uuid().optional(),
    viewId: z.uuid().optional(),
    overview: z.boolean().optional(),
    relationships: z.boolean().optional(),
    search: z.string().max(200).optional(),
    rows: z.string().max(50).optional(),
  }),
  component: TablesRoute,
});

function TablesRoute() {
  const { tableId, rowId, viewId, overview, relationships, search, rows } = Route.useSearch();
  return (
    <TablesWorkspace
      tableId={tableId}
      rowId={rowId}
      viewId={viewId}
      overview={overview}
      relationships={relationships}
      query={search ?? ""}
      rows={rows}
    />
  );
}
