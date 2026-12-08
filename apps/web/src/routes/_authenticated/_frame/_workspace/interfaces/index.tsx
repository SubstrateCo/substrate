import { createFileRoute } from "@tanstack/react-router";

import { InterfacesWorkspace } from "@/components/interfaces/interfaces-workspace";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interfaces/")({
  validateSearch: z.object({
    interfaceId: z.uuid().optional(),
    search: z.string().max(200).optional(),
  }),
  component: InterfacesRoute,
});
function InterfacesRoute() {
  const { interfaceId, search } = Route.useSearch();
  return (
    <AppAvailability app="interfaces">
      <InterfacesWorkspace interfaceId={interfaceId} query={search ?? ""} />
    </AppAvailability>
  );
}
