import { createFileRoute } from "@tanstack/react-router";

import {
  isPipelineView,
  recordCollectionSearch,
} from "@/components/crm-records/collection/record-collection-search";
import { CrmWorkspace } from "@/components/crm/crm-workspace";
import { PageBody } from "@/components/layout/page-layout";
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
    <PageBody
      width={section === "settings" ? "reading" : "full"}
      scroll={section !== "settings" && isPipelineView({ archived, dealView }) ? "content" : "page"}
    >
      <CrmWorkspace
        section={section}
        recordId={recordId}
        filters={{ search, archived, dealView }}
      />
    </PageBody>
  );
}
