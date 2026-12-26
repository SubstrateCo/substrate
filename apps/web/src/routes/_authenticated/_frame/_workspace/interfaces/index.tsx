import { createFileRoute } from "@tanstack/react-router";

import { InterfacesWorkspace } from "@/components/interfaces/interfaces-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interfaces/")({
  validateSearch: z.object({
    interfaceId: z.uuid().optional(),
    overview: z.boolean().optional(),
    search: z.string().max(200).optional(),
  }),
  component: InterfacesRoute,
});

function InterfacesRoute() {
  const { interfaceId, overview, search } = Route.useSearch();
  return <InterfacesWorkspace interfaceId={interfaceId} overview={overview} query={search ?? ""} />;
}
