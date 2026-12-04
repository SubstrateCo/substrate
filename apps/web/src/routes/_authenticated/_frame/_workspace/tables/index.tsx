import { createFileRoute } from "@tanstack/react-router";

import { TablesWorkspace } from "@/components/tables/tables-workspace";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tables/")({
  validateSearch: z.object({
    tableId: z.uuid().optional(),
    rowId: z.uuid().optional(),
    viewId: z.uuid().optional(),
  }),
  component: TablesRoute,
});
function TablesRoute() {
  const { tableId, rowId, viewId } = Route.useSearch();
  return (
    <AppAvailability app="tables">
      <TablesWorkspace tableId={tableId} rowId={rowId} viewId={viewId} />
    </AppAvailability>
  );
}
