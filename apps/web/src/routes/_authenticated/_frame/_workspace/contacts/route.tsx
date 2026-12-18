import { createFileRoute, Outlet } from "@tanstack/react-router";

import {
  PageBody,
  PageContent,
  PageLayout,
  PageNavigationSidebar,
} from "@/components/layout/page-layout";
import { contactsSections } from "@/lib/contacts/sections";
import { sectionNavItems } from "@/routes/-helpers";
import { Building2, Users } from "lucide-react";
import { z } from "zod";

const sections = [
  { value: "people", label: "People", icon: Users },
  { value: "companies", label: "Companies", icon: Building2 },
] as const;

export const Route = createFileRoute("/_authenticated/_frame/_workspace/contacts")({
  component: ContactsLayout,
  validateSearch: z.object({
    section: z.enum(contactsSections).optional(),
  }),
});

function ContactsLayout() {
  const { organizationId } = Route.useRouteContext();
  const section = Route.useSearch({ select: (s) => s.section });
  return (
    <PageLayout id="contacts" aria-label="Contacts">
      <PageNavigationSidebar
        title="Contacts"
        items={sectionNavItems("/contacts", organizationId, section, sections)}
      />
      <PageContent key={section ?? "people"}>
        <PageBody>
          <Outlet />
        </PageBody>
      </PageContent>
    </PageLayout>
  );
}
