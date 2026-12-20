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
import { creationMetadata } from "./object-metadata.ts";
import {
  byAction,
  id,
  jsonRecord,
  page,
  pageInput,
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
const detailText = z.string().trim().min(1).max(1000).nullable().optional();
const contactResult = z.object({
  record: contactDetail.describe("The full contact record; its ID is profile.entityId."),
});
const interactionItems = z.object({
  items: z.array(jsonRecord),
  nextCursor: z
    .string()
    .nullable()
    .describe("Continuation when more interactions follow; null on the last page."),
});
const mutations = byAction([...contactWrite.options, ...interactionWrite.options]);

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
      .omit({ organizationId: true, afterEntityId: true })
      .extend({
        email: z.string().trim().min(1).max(1000).optional().describe("An exact email address."),
        phone: z.string().trim().min(1).max(1000).optional().describe("A phone number."),
        countryCode: contactIdentifierSearch.shape.countryCode.describe(
          "Two letters, such as US, for a phone number without a + prefix.",
        ),
        cursor: pageInput.cursor,
        includeMetadata: z.boolean().optional(),
      })
      .strict(),
    output: page(contactListItem).extend({ metadata: creationMetadata.optional() }),
  },
  create_contact: {
    targets: [
      { field: "companyEntityId", access: "edit", type: "company", replay: false },
      { field: "sourceMessageId", access: "message" },
    ],
    creates: { field: "record.entityId", type: "contact" },
    title: "Create contact",
    description:
      "Create a customer contact, not a user or messaging actor. The same call takes a stated email and phone, and a company with a job title. When the person comes from a message, set sourceMessageId to keep that message as the contact's source; everyone in the workspace can read contacts, and your owner's request in this turn to add this person is the approval. Search with list_contacts first; never invent contact details or merge on a name match. Returns the new ID in record.entityId.",
    readOnly: false,
    idempotent: true,
    input: mutations.createContact
      .omit({ organizationId: true, action: true })
      .extend({
        requestId,
        ...contactCreateExtras,
        extensions: scalarExtensionWrite.optional(),
        sourceMessageId: id.optional().describe("The message the contact comes from."),
        associate: z
          .boolean()
          .default(false)
          .describe("With sourceMessageId: also link the message's discussion to the contact."),
      })
      .strict(),
    output: z.object({ record: createdContact, extensions: scalarExtensionResult.optional() }),
  },
  update_contact: {
    targets: [{ field: "entityId", access: "edit", type: "contact" }],
    title: "Update contact",
    description:
      "Change only the contact fields you supply. notes replace the existing notes, so read them first.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.updateContact
      .omit({ organizationId: true, action: true })
      .extend({ requestId, extensions: scalarExtensionWrite.optional() })
      .strict(),
    output: z.object({ record: contactProfile, extensions: scalarExtensionResult.optional() }),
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
        type: contactIdentifierSearch.shape.type.optional().describe("Identifier: email or phone."),
        value: z
          .string()
          .trim()
          .min(1)
          .max(1000)
          .optional()
          .describe("Identifier: the email address or phone number."),
        extension: z
          .string()
          .regex(/^[0-9]+$/)
          .max(20)
          .nullable()
          .optional(),
        countryCode: z
          .string()
          .length(2)
          .optional()
          .describe(
            "Two letters, such as US: of a phone number without a + prefix, or of an address.",
          ),
        label: detailText.describe("Such as Work or Mobile."),
        isPrimary: z.boolean().optional(),
        url: z
          .url({ protocol: /^https?$/ })
          .max(4000)
          .optional()
          .describe("Url: the address."),
        streetAddress: detailText,
        extendedAddress: detailText,
        city: detailText,
        region: detailText,
        postalCode: detailText,
        formattedAddress: detailText,
      })
      .strict(),
    output: contactResult,
  },
  list_interactions: {
    title: "List interactions",
    description:
      "Read customer interactions, newest occurrence first. Set entityId for the history of a contact, or of a company or deal, which covers its contacts and the interactions linked to it (linkedOnly keeps only the linked ones); no other filter applies then. To filter by period, kind, origin or words in a participant's name or the summary, leave entityId out and set contactEntityId or companyEntityId, or neither for the whole workspace. A period is from (inclusive) to until (exclusive), at most 32 days; omit both for all time. A manual note is not proof of customer contact.",
    readOnly: true,
    input: z
      .object({
        entityId: id
          .optional()
          .describe("A contact, a company or a deal. Omit to search the whole workspace."),
        linkedOnly: z
          .boolean()
          .default(false)
          .describe("With a company or deal entityId: only interactions linked to the record."),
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
        search: z.string().trim().min(1).max(200).optional(),
        limit: z.number().int().min(1).max(100).default(50),
        cursor: pageInput.cursor,
      })
      .strict()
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
  create_interaction: {
    targets: [
      { field: "participants", access: "edit", type: "contact" },
      { field: "sourceMessageId", access: "message" },
    ],
    creates: { field: "record.entityId", type: "contact_interaction" },
    title: "Record interaction",
    description:
      "Record a customer interaction and when it occurred. Use it when your owner tells you about a call, meeting, email or note; their request is the approval, so record it without asking again. Put every contact who took part in participants: one meeting with three people is one interaction, not three. To record a workspace message as an interaction, set sourceMessageId: the summary keeps the message as provenance, everyone in the workspace can read it even after source access changes, and one message makes one interaction, so a repeat returns the existing one. Do not copy a private message into a summary without sourceMessageId.",
    readOnly: false,
    idempotent: true,
    input: mutations.createInteraction
      .omit({ organizationId: true, action: true })
      .extend({
        requestId,
        sourceMessageId: id.optional().describe("The message this interaction records."),
      })
      .strict(),
    output: recordResult,
  },
  update_interaction: {
    targets: [{ field: "entityId", access: "edit", type: "contact_interaction" }],
    title: "Update interaction",
    description:
      "Change only the fields you supply. participants replaces the whole list. Participants, kind and times change only on a manual interaction; a meeting or a published message keeps them, and only its summary can change.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.updateInteraction
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: recordResult,
  },
} as const;
