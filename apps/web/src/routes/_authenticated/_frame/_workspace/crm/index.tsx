import { createFileRoute, redirect } from "@tanstack/react-router";

import { CrmWorkspace } from "@/components/crm/crm-workspace";
import { recordCollectionSearch } from "@/components/records/collection/record-collection-search";
import { crmSections } from "@/components/records/record-kinds";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/crm/")({
  component: CrmRoute,
  validateSearch: z.object({
    section: z.enum(crmSections).optional(),
    recordId: z.uuid().optional(),
    ...recordCollectionSearch.shape,
  }),
  beforeLoad: ({ search }) => {
    if (!search.section)
      throw redirect({
        to: "/crm",
        search: { ...search, section: "deals" },
        replace: true,
        resetScroll: false,
      });
  },
});

function CrmRoute() {
  const { section, recordId, search, archived, dealView } = Route.useSearch();
  return (
    <AppAvailability app="crm">
      <CrmWorkspace
        section={section}
        recordId={recordId}
        filters={{ search, archived, dealView }}
      />
    </AppAvailability>
  );
}
