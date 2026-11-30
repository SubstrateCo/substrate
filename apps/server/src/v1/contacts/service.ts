import type {
  CompanyWrite,
  contactFromMessage,
  ContactWrite,
} from "@substrate/contracts/contacts/input";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope-types";
import { serviceResult } from "../../shared/service-result";
import { exportCrm } from "../crm/export";
import type { z } from "zod";

export function createContactsService(deps: { publish: CommittedPublisher }) {
  return {
    export: exportCrm,
    list: (
      scope: WorkspaceScope,
      input: Parameters<WorkspaceScope["repositories"]["contacts"]["listContacts"]>[0],
    ) => serviceResult(() => scope.repositories.contacts.listContacts(input)),
    get: (scope: WorkspaceScope, id: string) =>
      serviceResult(() => scope.repositories.contacts.getContact(id)),
    fromMessage: (scope: WorkspaceScope, input: z.output<typeof contactFromMessage>) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction((repos) =>
            repos.crmFromMessage.create({ ...input, kind: "contact" }),
          ),
        ),
      ),
    candidates: (
      scope: WorkspaceScope,
      input: Parameters<WorkspaceScope["repositories"]["contacts"]["findByIdentifier"]>[0],
    ) => serviceResult(() => scope.repositories.contacts.findByIdentifier(input)),
    mutate: (scope: WorkspaceScope, input: ContactWrite) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction(async (repos) => {
            switch (input.action) {
              case "createContact":
                return repos.contacts.createContact(input);
              case "updateContact":
                return repos.contacts.updateContact(input.entityId, input);
              case "archive":
                return repos.contacts.archive(input.entityId, input.archived);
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
              case "setAffiliation":
                return repos.contacts.setAffiliation(input);
              case "removeAffiliation":
                await repos.contacts.removeAffiliation(
                  input.contactEntityId,
                  input.companyEntityId,
                );
                return { entityId: input.contactEntityId };
            }
          }),
        ),
      ),
    listCompanies: (
      scope: WorkspaceScope,
      input: Parameters<WorkspaceScope["repositories"]["companies"]["listCompanies"]>[0],
    ) => serviceResult(() => scope.repositories.companies.listCompanies(input)),
    getCompany: (scope: WorkspaceScope, id: string) =>
      serviceResult(() => scope.repositories.companies.getCompany(id)),
    mutateCompany: (scope: WorkspaceScope, input: CompanyWrite) =>
      serviceResult(async () =>
        deps.publish(
          await scope.repositories.transaction(async (repos) => {
            switch (input.action) {
              case "createCompany":
                return repos.companies.createCompany(input);
              case "updateCompany":
                return repos.companies.updateCompany(input.entityId, input);
              case "archive":
                return repos.companies.archiveCompany(input.entityId, input.archived);
            }
          }),
        ),
      ),
  };
}
export type ContactsService = ReturnType<typeof createContactsService>;
