import { createFileRoute, Outlet } from "@tanstack/react-router";

import { PageLayout, PageNavigationSidebar } from "@/components/layout/page-layout";
import type { PageSidebarNavItem } from "@/components/layout/page-layout/page-sidebar-nav";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { contactsSections, type ContactsSection } from "@/lib/contacts/sections";
import { Building2, Users } from "lucide-react";
import { z } from "zod";

const sections = [
  { value: "people", label: "People", icon: Users },
  { value: "companies", label: "Companies", icon: Building2 },
] as const;

function contactSectionNavItems(
  organizationId: string,
  currentSection: ContactsSection | undefined,
): PageSidebarNavItem[] {
  return sections.map(({ value, label, icon }) => ({
    key: value,
    label,
    icon,
    link: { to: "/contacts", search: { workspaceId: organizationId, section: value } },
    current: currentSection === value,
  }));
}

export const Route = createFileRoute("/_authenticated/_frame/_workspace/contacts")({
  component: ContactsLayout,
  validateSearch: z.object({
    section: z.enum(contactsSections).optional().catch(undefined),
  }),
});

function ContactsLayout() {
  const { organizationId } = Route.useRouteContext();
  const desktop = useMinWidth("md");
  const section = Route.useSearch({ select: (s) => s.section });
  return (
    <PageLayout id="contacts" aria-label="Contacts">
      {!desktop && (
        <PageNavigationSidebar
          title="Contacts"
          items={contactSectionNavItems(organizationId, section)}
        />
      )}
      <Outlet />
    </PageLayout>
  );
}
