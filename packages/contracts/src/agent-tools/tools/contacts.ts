import { contactIdentifierSearch, contactsList, contactWrite } from "../../contacts/input.ts";
import {
  contactDetail,
  contactListItem,
  contactProfile,
  createdContact,
} from "./customer-results.ts";
import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { creationMetadata, creationMetadataInput } from "./object-metadata.ts";
import {
  batchTargets,
  compactRecordBatchResult,
  recordBatch,
  recordBatchReturning,
  recordUpdates,
} from "./record-batch.ts";
import { byAction, id, page, pageInput, queryInput, requestId } from "./shared.ts";
import { z } from "zod";

export const contactDetailActions = [
  "addIdentifier",
  "updateIdentifier",
  "removeIdentifier",
  "addAddress",
  "updateAddress",
  "removeAddress",
  "addUrl",
  "updateUrl",
  "removeUrl",
] as const;
const mutations = byAction([...contactWrite.options]);
const detailChanges = z.discriminatedUnion("action", [
  mutations.addIdentifier.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.updateIdentifier.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.removeIdentifier.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.addAddress.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.updateAddress.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.removeAddress.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.addUrl.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.updateUrl.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.removeUrl.omit({ organizationId: true, contactEntityId: true }).strict(),
]);
const affiliationChanges = z.discriminatedUnion("action", [
  mutations.setAffiliation.omit({ organizationId: true, contactEntityId: true }).strict(),
  mutations.removeAffiliation.omit({ organizationId: true, contactEntityId: true }).strict(),
]);
const updatedContact = contactProfile.extend(
  contactDetail
    .pick({ identifiers: true, addresses: true, urls: true, affiliations: true })
    .partial().shape,
);

/** Details a new contact can take in the same call. */
const contactCreateExtras = {
  email: z.email().max(320).optional().describe("The contact's primary email address."),
  phone: z.string().trim().min(1).max(100).optional().describe("The primary phone number."),
  phoneCountryCode: z
    .string()
    .length(2)
    .optional()
    .describe("Two-letter country, for a phone number without a country prefix."),
  companyEntityId: id.optional().describe("The company the contact works at."),
  title: z.string().max(300).optional().describe("Job title at that company."),
};

/** Contacts. They are core: every workspace has them. */
export const contactTools = {
  list_contacts: {
    title: "List and search contacts",
    description:
      "List or search customer contacts by part of their name, ignoring case, or find the contacts with an exact email address or phone number. Phone numbers match in any format; set countryCode for a number without a country prefix. Never infer identity from a search match alone. If the owner explicitly identifies duplicates and requests a merge, resolve the pair and survivor from their criteria. Ask if ambiguous. With email or phone, items carry only contact.entityId and contact.displayName, on one page. Set includeMetadata only for shared field definitions and scalar extension schema before creation, even when no records match.",
    readOnly: true,
    input: contactsList
      .omit({ organizationId: true, afterEntityId: true, search: true })
      .extend({
        email: contactIdentifierSearch.shape.value.optional().describe("An exact email address."),
        phone: contactIdentifierSearch.shape.value.optional().describe("A phone number."),
        countryCode: contactIdentifierSearch.shape.countryCode.describe(
          "Two letters, such as US, for a phone number without a + prefix.",
        ),
        cursor: pageInput.cursor,
        ...queryInput,
        ...creationMetadataInput,
      })
      .strict(),
    output: page(contactListItem).extend({ metadata: creationMetadata.optional() }),
  },
  create_contacts: {
    targets: batchTargets("records", [
      { field: "companyEntityId", access: "edit", type: "company", replay: false },
      { field: "sourceMessageId", access: "message" },
    ]),
    creates: { field: "records[].recordId", compactField: "recordIds[]", type: "contact" },
    title: "Create contacts",
    description:
      "Create 1–100 customer contacts in one atomic call, not users or messaging actors. Each record takes a stated email and phone, and a company with a job title. When a person comes from a message, set sourceMessageId to keep that message as the contact's source; everyone in the workspace can read contacts, and your owner's request in this turn to add the person is the approval. Search with list_contacts first; never invent contact details or merge on a name match. Results follow input order, with each full result in detail by default. Set returning: 'ids' for ordered recordIds and empty records, without loading final details.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        returning: recordBatchReturning,
        records: recordBatch(
          mutations.createContact
            .omit({ organizationId: true, action: true })
            .extend({
              ...contactCreateExtras,
              extensions: scalarExtensionWrite.optional(),
              sourceMessageId: id.optional().describe("The message the contact comes from."),
              associate: z
                .boolean()
                .default(false)
                .describe(
                  "With sourceMessageId: also link the message's discussion to the contact.",
                ),
            })
            .strict(),
        ),
      })
      .strict(),
    output: compactRecordBatchResult(
      z.object({ record: createdContact, extensions: scalarExtensionResult.optional() }),
    ),
  },
  update_contacts: {
    targets: batchTargets("updates", [
      { field: "recordId", access: "edit", type: "contact" },
      {
        field: "changes.affiliations[].companyEntityId",
        access: "edit",
        type: "company",
      },
    ]),
    shows: [
      {
        field: "records[].detail.record.affiliations[].company.entityId",
        type: "company",
      },
    ],
    title: "Update contacts",
    description:
      "Update 1–100 distinct contacts in one atomic call. Supply updates with recordId and changes per contact, or recordIds and changes to apply the same changes to every contact; do not mix the forms. Only supplied fields change. Use changes.details for ordered email, phone, address and URL actions, and changes.affiliations for ordered setAffiliation or removeAffiliation actions with companyEntityId. Multiple actions on one contact belong in one update. Detail updates replace the detail's fields; update and remove need its ID from get_records. A phone needs countryCode or a + prefix. Notes replace existing notes; read them first. For an explicitly requested merge of a confirmed pair, verify all details are preserved on the chosen contact before using archive_records on the duplicate. Results follow input order; by default nested changes also return the resulting detail arrays on detail.record. Set returning: 'ids' for ordered recordIds and empty records, without loading final details.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: recordUpdates(
      mutations.updateContact
        .omit({ organizationId: true, action: true, entityId: true })
        .extend({
          extensions: scalarExtensionWrite.optional(),
          details: z.array(detailChanges).min(1).max(100).optional(),
          affiliations: z.array(affiliationChanges).min(1).max(100).optional(),
        })
        .strict(),
      { returning: recordBatchReturning },
    ),
    output: compactRecordBatchResult(
      z.object({ record: updatedContact, extensions: scalarExtensionResult.optional() }),
    ),
  },
} as const;
