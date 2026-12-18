import { createFileRoute, Outlet } from "@tanstack/react-router";

import { crmSections } from "@/components/crm-records/record-kinds";
import { PageContent, PageLayout, PageNavigationSidebar } from "@/components/layout/page-layout";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { sectionNavItems } from "@/routes/-helpers";
import { Handshake, Settings } from "lucide-react";
import { z } from "zod";

const sections = [
  { value: "deals", label: "Deals", icon: Handshake },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

export const Route = createFileRoute("/_authenticated/_frame/_workspace/crm")({
  component: CrmLayout,
  validateSearch: z.object({
    section: z.enum(crmSections).optional(),
  }),
});

function CrmLayout() {
  const { organizationId } = Route.useRouteContext();
  const section = Route.useSearch({ select: (s) => s.section });
  return (
    <AppAvailability app="crm">
      <PageLayout id="crm" aria-label="CRM workspace">
        <PageNavigationSidebar
          title="CRM"
          items={sectionNavItems("/crm", organizationId, section, sections)}
        />
        <PageContent key={section ?? "deals"}>
          <Outlet />
        </PageContent>
      </PageLayout>
    </AppAvailability>
  );
}
