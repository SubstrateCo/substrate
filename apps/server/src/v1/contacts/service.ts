import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";

import type { WorkspaceScope } from "../../shared/scope/types";

export function mutateContact(scope: WorkspaceScope, input: ContactWrite) {
  return scope.repositories.transaction(async (repos) => {
    switch (input.action) {
      case "createContact":
        return repos.contacts.createContact(input);
      case "updateContact":
        return repos.contacts.updateContact(input.entityId, input);
      case "archive":
        return repos.contacts.archive(input.entityId, input.archived);
      case "setAffiliation":
        return repos.contacts.setAffiliation(input);
      case "removeAffiliation":
        await repos.contacts.removeAffiliation(input.contactEntityId, input.companyEntityId);
        return { entityId: input.contactEntityId };
      case "addIdentifier":
      case "updateIdentifier":
      case "removeIdentifier":
      case "addAddress":
      case "updateAddress":
      case "removeAddress":
      case "addUrl":
      case "updateUrl":
      case "removeUrl":
        return repos.contacts.mutateContactDetail(input);
    }
  });
}

export function mutateCompany(scope: WorkspaceScope, input: CompanyWrite) {
  return scope.repositories.transaction(async (repos) => {
    switch (input.action) {
      case "createCompany":
        return repos.companies.createCompany(input);
      case "updateCompany":
        return repos.companies.updateCompany(input.entityId, input);
      case "archive":
        return repos.companies.archiveCompany(input.entityId, input.archived);
    }
  });
}
