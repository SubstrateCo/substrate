import { contactIdentifierSearch } from "../../contacts/input.ts";
import { crmReportFilters } from "../../crm/report-input.ts";
import { id, level, timestamp } from "./shared.ts";
import { z } from "zod";

/** Key fields for composing customer tools; other existing payload fields stay intact. */
export const contactProfile = z
  .object({
    entityId: id,
    displayName: z.string(),
    givenName: z.string().nullable(),
    familyName: z.string().nullable(),
    notes: z.string().nullable(),
    archivedAt: timestamp.nullable(),
  })
  .catchall(z.json());

export const companyRecord = z
  .object({
    entityId: id,
    name: z.string(),
    website: z.string().nullable(),
    domain: z.string().nullable(),
    summary: z.string(),
    archivedAt: timestamp.nullable(),
  })
  .catchall(z.json());

const identifier = z
  .object({
    id,
    type: contactIdentifierSearch.shape.type,
    value: z.string(),
    isPrimary: z.boolean(),
  })
  .catchall(z.json());
const affiliation = z
  .object({
    affiliation: z
      .object({ companyEntityId: id, title: z.string(), isPrimary: z.boolean() })
      .catchall(z.json()),
    company: companyRecord,
  })
  .catchall(z.json());

export const contactDetail = z
  .object({
    profile: contactProfile,
    identifiers: z.array(identifier),
    addresses: z.array(z.object({ id }).catchall(z.json())),
    urls: z.array(z.object({ id, url: z.string() }).catchall(z.json())),
    affiliations: z.array(affiliation),
    archivedAt: timestamp.nullable(),
    level,
  })
  .catchall(z.json());

export const createdContact = z.union([
  contactProfile.extend({
    identifiers: z.array(identifier).optional(),
    affiliations: z.array(affiliation).optional(),
  }),
  contactDetail.extend({ entityId: id }),
]);

/** Identifier searches return only the contact's ID and name. */
export const contactListItem = z
  .object({
    contact: contactProfile.pick({ entityId: true, displayName: true }).catchall(z.json()),
  })
  .catchall(z.json());

export const dealRecord = z
  .object({
    entityId: id,
    title: z.string(),
    version: z.number().int(),
    stageId: id,
    stageName: z.string().nullable().optional().describe("Present on lists and record reads."),
    outcome: crmReportFilters.shape.outcome.unwrap(),
    ownerActorEntityId: id,
    companyEntityId: id.nullable(),
    amount: z.string().nullable(),
    currency: z.string().nullable(),
    expectedCloseDate: z.iso.date().nullable(),
    summary: z.string(),
    archivedAt: timestamp.nullable(),
  })
  .catchall(z.json());

export const companyDetail = z.object({ company: companyRecord }).catchall(z.json());
export const dealDetail = z.object({ deal: dealRecord }).catchall(z.json());
