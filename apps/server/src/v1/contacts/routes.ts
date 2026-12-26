import { contactFromMessage } from "@substrate/contracts/contacts/from-message";
import {
  companyWrite,
  contactsList,
  contactsRecord,
  contactWrite,
} from "@substrate/contracts/contacts/input";
import { contactRecordWrite } from "@substrate/contracts/contacts/records";

import type { Endpoints } from "../../shared/endpoint";
import { mutateCompany, mutateContact } from "./service";
import { Hono } from "hono";

export function createContactsRoutes(ep: Endpoints) {
  return new Hono()
    .get(
      "/",
      ...ep.workspace("query", contactsList, (s, input) =>
        s.repositories.contacts.contactListPage(input),
      ),
    )
    .get(
      "/record",
      ...ep.workspace("query", contactsRecord, (s, input) =>
        s.repositories.contacts.getContact(input.entityId),
      ),
    )
    .get(
      "/follow-ups",
      ...ep.workspace("query", contactsRecord, (s, input) =>
        s.repositories.contactRecords.followUps(input.entityId),
      ),
    )
    .post(
      "/follow-ups",
      ...ep.workspaceWrite("json", contactRecordWrite, (s, input) =>
        s.repositories.contactRecords.createFollowUp(input),
      ),
    )
    .post(
      "/from-message",
      ...ep.workspaceWrite("json", contactFromMessage, (s, input) =>
        s.repositories.transaction((repos) => repos.contactFromMessage.create(input)),
      ),
    )
    .post("/mutations", ...ep.workspaceWrite("json", contactWrite, mutateContact))
    .get(
      "/companies",
      ...ep.workspace("query", contactsList, (s, input) =>
        s.repositories.companies.companyListPage(input),
      ),
    )
    .get(
      "/company",
      ...ep.workspace("query", contactsRecord, (s, input) =>
        s.repositories.companies.getCompany(input.entityId),
      ),
    )
    .post("/companies/mutations", ...ep.workspaceWrite("json", companyWrite, mutateCompany));
}
