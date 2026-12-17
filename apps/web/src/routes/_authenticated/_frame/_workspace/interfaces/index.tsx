import { createFileRoute } from "@tanstack/react-router";

import { InterfacesWorkspace } from "@/components/interfaces/interfaces-workspace";
import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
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
      <PageLayout id="interfaces" aria-label="Interfaces application">
        <PageContent>
          <PageBody>
            <InterfacesWorkspace interfaceId={interfaceId} query={search ?? ""} />
          </PageBody>
        </PageContent>
      </PageLayout>
    </AppAvailability>
  );
}
