import { createFileRoute } from "@tanstack/react-router";

import { ContactsWorkspace } from "@/components/contacts/contacts-workspace";
import { recordCollectionSearch } from "@/components/contacts/records/collection/record-collection-search";
import { preferences } from "@/lib/device-preferences";
import { redirectToSection } from "@/routes/-helpers";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/contacts/")({
  component: ContactsRoute,
  validateSearch: z.object({
    recordId: z.uuid().optional(),
    search: recordCollectionSearch.shape.search,
    archived: recordCollectionSearch.shape.archived,
  }),
  beforeLoad: ({ search, preload }) => {
    if (!search.section) redirectToSection(preferences.contactsSection.read());
    if (!preload) preferences.contactsSection.write(search.section);
  },
});

function ContactsRoute() {
  const { section, recordId, search, archived } = Route.useSearch();
  return <ContactsWorkspace section={section} recordId={recordId} filters={{ search, archived }} />;
}
