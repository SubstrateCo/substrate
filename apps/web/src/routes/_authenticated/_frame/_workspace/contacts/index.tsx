import { createFileRoute } from "@tanstack/react-router";

import { ContactsWorkspace } from "@/components/contacts/contacts-workspace";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/contacts/")({
  component: ContactsRoute,
  validateSearch: z.object({
    section: z.enum(["people", "companies"]).optional(),
    recordId: z.uuid().optional(),
  }),
});

function ContactsRoute() {
  const { section, recordId } = Route.useSearch();
  return <ContactsWorkspace section={section} recordId={recordId} />;
}
