import { contactIdentifierSearch, contactsList, contactWrite } from "../../contacts/input.ts";
import {
  interactionFields,
  interactionOrigins,
  interactionWrite,
} from "../../context/interactions.ts";
import {
  contactDetail,
  contactListItem,
  contactProfile,
  createdContact,
} from "./customer-results.ts";
import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { creationMetadata, creationMetadataInput } from "./object-metadata.ts";
import { batchTargets, recordBatch, recordBatchResult, recordUpdates } from "./record-batch.ts";
import {
  byAction,
  id,
  jsonRecord,
  page,
  pageInput,
  queryInput,
  recordResult,
  requestId,
  timestamp,
} from "./shared.ts";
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
const contactResult = z.object({
  record: contactDetail.describe("The full contact record; its ID is profile.entityId."),
});
const interactionItems = page(jsonRecord);
const mutations = byAction([...contactWrite.options, ...interactionWrite.options]);
const identifier = mutations.addIdentifier.shape;
const address = mutations.addAddress.shape;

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

/** Contacts and their interaction history. They are core: every workspace has them. */
export const contactTools = {
  list_contacts: {
    title: "List and search contacts",
    description:
      "List or search customer contacts by part of their name, ignoring case, or find the contacts with an exact email address or phone number. Phone numbers match in any format; set countryCode for a number without a country prefix. A match is a candidate, not proof of identity. With email or phone, items carry only contact.entityId and contact.displayName, on one page. Set includeMetadata only for shared field definitions and scalar extension schema before creation, even when no records match.",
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
    creates: { field: "records[].recordId", type: "contact" },
    title: "Create contacts",
    description:
      "Create 1–100 customer contacts in one atomic call, not users or messaging actors. Each record takes a stated email and phone, and a company with a job title. When a person comes from a message, set sourceMessageId to keep that message as the contact's source; everyone in the workspace can read contacts, and your owner's request in this turn to add the person is the approval. Search with list_contacts first; never invent contact details or merge on a name match. Results follow input order, with each full result in detail.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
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
    output: recordBatchResult(
      z.object({ record: createdContact, extensions: scalarExtensionResult.optional() }),
    ),
  },
  update_contacts: {
    targets: batchTargets("updates", [{ field: "recordId", access: "edit", type: "contact" }]),
    title: "Update contacts",
    description:
      "Update 1–100 distinct contacts in one atomic call. Each update takes recordId and changes; only supplied fields change. notes replace the existing notes, so read them first. Results follow input order.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: recordUpdates(
      mutations.updateContact
        .omit({ organizationId: true, action: true, entityId: true })
        .extend({ extensions: scalarExtensionWrite.optional() })
        .strict(),
    ),
    output: recordBatchResult(
      z.object({ record: contactProfile, extensions: scalarExtensionResult.optional() }),
    ),
  },
  change_contact_detail: {
    targets: [{ field: "contactEntityId", access: "edit", type: "contact" }],
    title: "Change contact email, phone, address or URL",
    description:
      "Add, update or remove one email or phone (identifier), postal address or web URL on a contact. Update and remove take the detail's ID from get_record. An update replaces the detail's fields. A phone number needs its country: set countryCode, such as US, or write the number with its + prefix. isPrimary true makes it the primary of its kind. Record only what a person or message states. Returns the contact in record.profile, with identifiers, addresses, urls and affiliations beside it.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    // One flat object: some MCP clients show no fields for a tool whose input is a union. The
    // server checks the fields of each action with the contact form's own schema.
    input: z
      .object({
        requestId,
        action: z
          .enum(contactDetailActions)
          .describe(
            "add, update or remove an Identifier (an email or phone), an Address or a Url. Use add for a new number or address; update replaces an existing one.",
          ),
        contactEntityId: id,
        id: id
          .optional()
          .describe("The detail's ID from the contact payload. Needed to update or remove."),
        type: identifier.type.optional().describe("Identifier: email or phone."),
        value: identifier.value
          .optional()
          .describe("Identifier: the email address or phone number."),
        extension: identifier.extension,
        countryCode: identifier.countryCode.describe(
          "Two letters, such as US: of a phone number without a + prefix, or of an address.",
        ),
        label: identifier.label.describe("Such as Work or Mobile."),
        isPrimary: identifier.isPrimary,
        url: mutations.addUrl.shape.url.optional().describe("Url: the address."),
        streetAddress: address.streetAddress,
        extendedAddress: address.extendedAddress,
        city: address.city,
        region: address.region,
        postalCode: address.postalCode,
        formattedAddress: address.formattedAddress,
      })
      .strict(),
    output: contactResult,
  },
  list_interactions: {
    title: "List interactions",
    description:
      "Read customer interactions, newest occurrence first. Set recordId for the history of a contact or of a company, which covers its contacts and the interactions linked to it (linkedOnly keeps only the linked ones); no other filter applies then. To filter by period, kind, origin or words in a participant's name or the summary, leave recordId out and set contactEntityId or companyEntityId, or neither for the whole workspace. A period is from (inclusive) to until (exclusive), at most 32 days; omit both for all time. A manual note is not proof of customer contact.",
    readOnly: true,
    input: z
      .object({
        recordId: id
          .optional()
          .describe("A contact or a company. Omit to search the whole workspace."),
        linkedOnly: z
          .boolean()
          .default(false)
          .describe("With a company recordId: only interactions linked to the record."),
        from: timestamp.optional().describe("Workspace search only: start of the period."),
        until: timestamp.optional().describe("Workspace search only: end of the period."),
        contactEntityId: id
          .optional()
          .describe("Workspace search only: interactions this contact took part in."),
        companyEntityId: id
          .optional()
          .describe(
            "Workspace search only: interactions with the company's affiliated contacts and linked to it.",
          ),
        kind: interactionFields.shape.kind.optional(),
        origin: z.enum(interactionOrigins).optional().describe(interactionOrigins.join(" | ")),
        query: queryInput.query.unwrap().min(1).optional(),
        limit: z.number().int().min(1).max(100).default(50),
        cursor: pageInput.cursor,
      })
      .strict()
      .refine(
        ({ recordId, linkedOnly, query, origin, kind, contactEntityId, companyEntityId, from }) =>
          recordId
            ? !(query || origin || kind || contactEntityId || companyEntityId || from)
            : !linkedOnly,
        "Use recordId alone or with linkedOnly for company history. Omit both for workspace filters.",
      )
      .refine((value) => !value.from === !value.until, "Supply both from and until, or neither.")
      .refine(
        (value) =>
          !value.from ||
          !value.until ||
          (Date.parse(value.until) > Date.parse(value.from) &&
            Date.parse(value.until) - Date.parse(value.from) <= 32 * 86_400_000),
        "A period must end after it starts and last at most 32 days.",
      ),
    output: interactionItems,
  },
  create_interactions: {
    targets: batchTargets("records", [
      { field: "participants[]", access: "edit", type: "contact" },
      { field: "sourceMessageId", access: "message" },
    ]),
    creates: { field: "records[].recordId", type: "contact_interaction" },
    title: "Record interactions",
    description:
      "Record 1–100 customer interactions in one atomic call, with when each occurred. Use it when your owner tells you about calls, meetings, emails or notes; their request is the approval, so record them without asking again. Put every contact who took part in participants: one meeting with three people is one interaction, not three. To record a workspace message as an interaction, set sourceMessageId: the summary keeps the message as provenance, everyone in the workspace can read it even after source access changes, and one message makes one interaction, so a repeat returns the existing one. Name each sourceMessageId at most once per batch. Do not copy a private message into a summary without sourceMessageId. Results follow input order.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        records: recordBatch(
          mutations.createInteraction
            .omit({ organizationId: true, action: true })
            .extend({
              sourceMessageId: id.optional().describe("The message this interaction records."),
            })
            .strict(),
        ).refine((records) => {
          const sources = records.flatMap((record) =>
            record.sourceMessageId ? [record.sourceMessageId] : [],
          );
          return new Set(sources).size === sources.length;
        }, "Supply each sourceMessageId only once; one message makes one interaction."),
      })
      .strict(),
    output: recordBatchResult(recordResult),
  },
  update_interactions: {
    targets: batchTargets("updates", [
      { field: "recordId", access: "edit", type: "contact_interaction" },
      { field: "changes.participants[]", access: "edit", type: "contact" },
    ]),
    title: "Update interactions",
    description:
      "Update 1–100 distinct interactions in one atomic call. Each update takes recordId and changes; only supplied fields change. participants replaces the whole list. Participants, kind and times change only on a manual interaction; a meeting or a published message keeps them, and only its summary can change. Results follow input order.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: recordUpdates(
      mutations.updateInteraction
        .omit({ organizationId: true, action: true, entityId: true })
        .strict(),
    ),
    output: recordBatchResult(recordResult),
  },
} as const;
