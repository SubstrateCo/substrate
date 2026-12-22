import { createFileRoute } from "@tanstack/react-router";

import { recordCollectionSearch } from "@/components/crm-records/collection/record-collection-search";
import { CrmWorkspace } from "@/components/crm/crm-workspace";
import { redirectToSection } from "@/routes/-helpers";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/crm/")({
  component: CrmRoute,
  validateSearch: z.object({
    recordId: z.uuid().optional(),
    ...recordCollectionSearch.shape,
  }),
  beforeLoad: ({ search }) => {
    if (!search.section) redirectToSection("deals");
  },
});

function CrmRoute() {
  const { section, recordId, search, archived, dealView } = Route.useSearch();
  return (
    <CrmWorkspace section={section} recordId={recordId} filters={{ search, archived, dealView }} />
  );
}
