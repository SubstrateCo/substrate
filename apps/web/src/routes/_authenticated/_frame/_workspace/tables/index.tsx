import { createFileRoute } from "@tanstack/react-router";

import { PageBody } from "@/components/layout/page-layout";
import { TablesWorkspace } from "@/components/tables/tables-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tables/")({
  validateSearch: z.object({
    tableId: z.uuid().optional(),
    rowId: z.uuid().optional(),
    viewId: z.uuid().optional(),
    search: z.string().max(200).optional(),
    // A rows clause in short form, such as `gt:10`.
    rows: z.string().max(50).optional(),
  }),
  component: TablesRoute,
});

function TablesRoute() {
  const { tableId, rowId, viewId, search, rows } = Route.useSearch();
  return (
    <PageBody scroll={tableId || rowId ? "content" : "page"}>
      <TablesWorkspace
        tableId={tableId}
        rowId={rowId}
        viewId={viewId}
        query={search ?? ""}
        rows={rows}
      />
    </PageBody>
  );
}
