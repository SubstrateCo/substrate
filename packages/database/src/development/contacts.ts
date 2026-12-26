import type { RepositoryContext } from "../core/repository-context";
import { contactApplicationRepository } from "../features/contacts/repository";
import type { developmentTeams } from "./data";

type SeedContact = (typeof developmentTeams)[number]["contacts"][number];

export async function seedDevelopmentContact(context: RepositoryContext, input: SeedContact) {
  const contacts = contactApplicationRepository(context);
  const contact = await contacts.createContact({
    displayName: input.name,
    givenName: input.givenName,
    familyName: input.familyName,
    notes: input.notes,
  });
  for (const [type, value] of [
    ["email", input.email],
    ["phone", input.phone],
  ] as const) {
    await contacts.mutateContactDetail({
      action: "addIdentifier",
      organizationId: context.scope.organizationId,
      contactEntityId: contact.entityId,
      type,
      value,
      label: "Work",
      isPrimary: true,
    });
  }
  await contacts.mutateContactDetail({
    action: "addUrl",
    organizationId: context.scope.organizationId,
    contactEntityId: contact.entityId,
    url: input.website,
    label: "Company website",
    isPrimary: true,
  });
  return contact;
}
