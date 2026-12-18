import { interactionDayRanges } from "@substrate/contracts/context/interactions";

import { createFileRoute, Outlet } from "@tanstack/react-router";

import {
  interactionLoggedBy,
  interactionSections,
  type InteractionSection,
} from "@/components/interactions/interaction-types";
import { MobileSectionNav } from "@/components/layout/navigation/mobile-section-nav";
import {
  PageBody,
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarNav,
} from "@/components/layout/page-layout";
import { pick } from "@/routes/-helpers";
import { Building2, LayoutDashboard, Users } from "lucide-react";
import { z } from "zod";

const sections = [
  { value: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { value: "people", label: "People", icon: Users },
  { value: "companies", label: "Companies", icon: Building2 },
] as const;

function directorySectionOf(section: InteractionSection): InteractionSection {
  if (section === "person") return "people";
  if (section === "company") return "companies";
  return section;
}

export const Route = createFileRoute("/_authenticated/_frame/_workspace/interactions")({
  validateSearch: z.object({
    section: z.enum(interactionSections).optional().default("dashboard"),
    days: z.enum(interactionDayRanges).optional().default("30"),
    loggedBy: z.enum(interactionLoggedBy).optional().default("me"),
    sourceCalendarEntityIds: z.array(z.uuid()).max(50).optional(),
    excludedSourceCalendarEntityIds: z.array(z.uuid()).max(50).optional(),
  }),
  component: InteractionsLayout,
});

function InteractionsLayout() {
  const { organizationId } = Route.useRouteContext();
  const { section, days, loggedBy, sourceCalendarEntityIds, excludedSourceCalendarEntityIds } =
    Route.useSearch({
      select: (s) =>
        pick(s, [
          "section",
          "days",
          "loggedBy",
          "sourceCalendarEntityIds",
          "excludedSourceCalendarEntityIds",
        ]),
    });
  const sectionLink = (value: InteractionSection) => ({
    to: "/interactions" as const,
    search: {
      workspaceId: organizationId,
      section: value,
      days: value === "dashboard" && days === "all" ? ("30" as const) : days,
      loggedBy,
      sourceCalendarEntityIds,
      excludedSourceCalendarEntityIds,
    },
  });
  const items = sections.map(({ value, label, icon }) => ({
    key: value,
    label,
    icon,
    link: sectionLink(value),
    current: directorySectionOf(section) === value,
  }));
  return (
    <PageLayout id="interactions" aria-label="Interactions workspace">
      <PageSidebar
        aria-label="Interactions"
        mobileNavigation={
          <MobileSectionNav
            label="Interactions views"
            current={items.find((item) => item.current)?.label ?? "Timeline"}
            items={[
              ...items.map(({ icon: Icon, ...item }) => ({
                ...item,
                icon: <Icon aria-hidden="true" />,
              })),
              {
                key: "timeline",
                label: "Timeline",
                link: sectionLink("timeline"),
                current: section === "timeline",
              },
            ]}
          />
        }
      >
        <PageSidebarHeader title="Interactions" />
        <PageSidebarContent>
          <PageSidebarNav label="Interactions views" items={items} />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent>
        <PageBody>
          <Outlet />
        </PageBody>
      </PageContent>
    </PageLayout>
  );
}
