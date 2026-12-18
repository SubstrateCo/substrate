import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  isPipelineView,
  recordCollectionSearch,
} from "@/components/crm-records/collection/record-collection-search";
import { crmSections } from "@/components/crm-records/record-kinds";
import { CrmWorkspace } from "@/components/crm/crm-workspace";
import {
  PageBody,
  PageContent,
  PageLayout,
  PageNavigationSidebar,
} from "@/components/layout/page-layout";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { Handshake, Settings } from "lucide-react";
import { z } from "zod";

const sections = [
  { value: "deals", label: "Deals", icon: Handshake },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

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
  const { organizationId } = Route.useRouteContext();
  const { section, recordId, search, archived, dealView } = Route.useSearch();
  return (
    <AppAvailability app="crm">
      <PageLayout id="crm" aria-label="CRM workspace">
        <PageNavigationSidebar
          title="CRM"
          items={sections.map(({ value, label, icon }) => ({
            key: value,
            label,
            icon,
            link: { to: "/crm", search: { workspaceId: organizationId, section: value } },
            current: section === value,
          }))}
        />
        <PageContent key={section ?? "deals"}>
          <PageBody
            width={section === "settings" ? "reading" : "full"}
            scroll={
              section !== "settings" && isPipelineView({ archived, dealView }) ? "content" : "page"
            }
          >
            <CrmWorkspace
              section={section}
              recordId={recordId}
              filters={{ search, archived, dealView }}
            />
          </PageBody>
        </PageContent>
      </PageLayout>
    </AppAvailability>
  );
}
