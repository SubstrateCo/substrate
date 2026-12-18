import { createFileRoute, redirect } from "@tanstack/react-router";

import { ContactsWorkspace } from "@/components/contacts/contacts-workspace";
import { recordCollectionSearch } from "@/components/crm-records/collection/record-collection-search";
import {
  PageBody,
  PageContent,
  PageLayout,
  PageNavigationSidebar,
} from "@/components/layout/page-layout";
import { contactsSections } from "@/lib/contacts/sections";
import { preferences } from "@/lib/device-preferences";
import { Building2, Users } from "lucide-react";
import { z } from "zod";

const sections = [
  { value: "people", label: "People", icon: Users },
  { value: "companies", label: "Companies", icon: Building2 },
] as const;

export const Route = createFileRoute("/_authenticated/_frame/_workspace/contacts/")({
  component: ContactsRoute,
  validateSearch: z.object({
    section: z.enum(contactsSections).optional(),
    recordId: z.uuid().optional(),
    search: recordCollectionSearch.shape.search,
    archived: recordCollectionSearch.shape.archived,
  }),
  beforeLoad: ({ search, preload }) => {
    if (!search.section)
      throw redirect({
        to: "/contacts",
        search: { ...search, section: preferences.contactsSection.read() },
        replace: true,
        resetScroll: false,
      });
    if (!preload) preferences.contactsSection.write(search.section);
  },
});

function ContactsRoute() {
  const { organizationId } = Route.useRouteContext();
  const { section, recordId, search, archived } = Route.useSearch();
  return (
    <PageLayout id="contacts" aria-label="Contacts">
      <PageNavigationSidebar
        title="Contacts"
        items={sections.map(({ value, label, icon }) => ({
          key: value,
          label,
          icon,
          link: { to: "/contacts", search: { workspaceId: organizationId, section: value } },
          current: section === value,
        }))}
      />
      <PageContent key={section ?? "people"}>
        <PageBody>
          <ContactsWorkspace section={section} recordId={recordId} filters={{ search, archived }} />
        </PageBody>
      </PageContent>
    </PageLayout>
  );
}
