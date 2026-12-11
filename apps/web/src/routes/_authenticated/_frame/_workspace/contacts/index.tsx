import { createFileRoute, redirect } from "@tanstack/react-router";

import { ContactsWorkspace } from "@/components/contacts/contacts-workspace";
import { recordCollectionSearch } from "@/components/records/collection/record-collection-search";
import { contactsSections } from "@/lib/contacts/sections";
import { preferences } from "@/lib/device-preferences";
import { z } from "zod";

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
  const { section, recordId, search, archived } = Route.useSearch();
  return <ContactsWorkspace section={section} recordId={recordId} filters={{ search, archived }} />;
}
