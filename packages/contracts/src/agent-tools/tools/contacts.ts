import { contactIdentifierSearch, contactsList, contactWrite } from "../../contacts/input.ts";
import {
  interactionFields,
  interactionOrigins,
  interactionWrite,
} from "../../context/interactions.ts";
import { recordLinks } from "./links.ts";
import { id, requestId, timestamp } from "./shared.ts";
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
const record = z.record(z.string(), z.json());
export const contactRecordDetail = z.object({ record, linked: recordLinks });
export { record as interactionRecordDetail };
const recordResult = z.object({ record: z.object({ entityId: id }).catchall(z.json()) });
const contactResult = z.object({
  record: record.describe("The full contact record."),
});
const interactionCursor = z.object({ occurredAt: timestamp, entityId: id }).strict();
const interactionItems = z.object({
  items: z.array(record),
  nextBefore: interactionCursor
    .nullable()
    .describe("Continuation when more interactions follow; null on the last page."),
});
const mutationSchemas = [...contactWrite.options, ...interactionWrite.options];
type MutationSchemas = {
  [S in (typeof mutationSchemas)[number] as S["shape"]["action"]["value"]]: S;
};
// SAFETY: each union member is keyed by its own literal discriminator.
const mutations = Object.fromEntries(
  mutationSchemas.map((schema) => [schema.shape.action.value, schema]),
) as MutationSchemas;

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
      "List or search readable customer contacts by part of their name, ignoring case. A name match is a candidate, not proof of identity. Use it to find a contact before you log an interaction or create a contact. Pass nextAfterEntityId as afterEntityId with the same search and archived to continue.",
    readOnly: true,
    input: contactsList.omit({ organizationId: true }).strict(),
    output: z.object({ items: z.array(record), nextAfterEntityId: id.nullable() }),
  },
  find_contacts: {
    title: "Find contacts by email or phone",
    description:
      "Find contacts that have this exact email address or phone number. Phone numbers match in any format; set countryCode for a number without a country prefix. A match is a candidate, not proof of identity. Use before creating a contact or adding a detail.",
    readOnly: true,
    input: contactIdentifierSearch.omit({ organizationId: true }).strict(),
    output: z.object({ items: z.array(z.object({ entityId: id, displayName: z.string() })) }),
  },
  create_contact: {
    targets: [{ field: "companyEntityId", access: "edit", type: "company", replay: false }],
    creates: { field: "record.entityId", type: "contact" },
    title: "Create contact",
    description:
      "Create a canonical customer contact, not a user or messaging actor. In the same call you can add a stated email and phone, and link the contact to a company with a job title. Later detail changes use change_contact_detail. Search with list_contacts or find_contacts first; never invent contact details or merge on a name match. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    input: mutations.createContact
      .omit({ organizationId: true, action: true })
      .extend({ requestId, ...contactCreateExtras })
      .strict(),
    output: recordResult,
  },
  create_contact_from_message: {
    targets: [
      { field: "messageId", access: "message" },
      { field: "companyEntityId", access: "edit", type: "company", replay: false },
    ],
    creates: { field: "entityId", type: "contact" },
    title: "Create contact from a message",
    description:
      "Create a confirmed new contact for a person a readable message names or wrote about, and keep that message as the contact's source. Takes the same fields as create_contact. Search with list_contacts or find_contacts first. Everyone in the workspace can read contacts: set consentToContactAudience only when your owner asked for this contact, which is the approval, or approved its fields. associate also links the discussion to the contact. Interactive turns only; no outreach or wakes.",
    readOnly: false,
    idempotent: true,
    input: mutations.createContact
      .omit({ organizationId: true, action: true })
      .extend({
        messageId: id.describe("The message the contact comes from."),
        requestId,
        consentToContactAudience: z.literal(true),
        associate: z.boolean().default(false).describe("Also link the discussion to the contact."),
        ...contactCreateExtras,
      })
      .strict(),
    output: z.object({ entityId: id, record }),
  },
  update_contact: {
    targets: [{ field: "entityId", access: "edit", type: "contact" }],
    title: "Update contact",
    description:
      "Change only supplied contact fields. Read first; notes replace the existing notes. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.updateContact
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: recordResult,
  },
  change_contact_detail: {
    targets: [{ field: "contactEntityId", access: "edit", type: "contact" }],
    title: "Change contact email, phone, address or URL",
    description:
      "Add, update or remove one email or phone (identifier), postal address or web URL on a contact. Update and remove take a detail ID from get_record's contact payload. An update replaces the detail's fields. A phone number needs its country: set countryCode, such as US, or write the number with its + prefix. isPrimary true makes it the primary of its kind. Never invent details; record only what a person or message states. Interactive turns only. Returns the contact.",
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
        type: z.enum(["email", "phone"]).optional().describe("Identifier: email or phone."),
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
  archive_contact: {
    targets: [{ field: "entityId", access: "edit", type: "contact" }],
    title: "Archive or restore contact",
    description:
      "Archive a contact, or restore it with archived false. An archived contact keeps its history but takes no new links or interactions. Needs edit access. Interactive turns only. Returns the contact.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        entityId: id,
        archived: z.boolean().describe("true archives the contact; false restores it."),
      })
      .strict(),
    output: contactResult,
  },
  list_interactions: {
    title: "Read a record's interactions",
    description:
      "Read the interaction history of a contact, newest occurrence first with entity ID as the tie-break. A company also works, and a deal when the workspace keeps deals: it covers its affiliated or participant contacts and interactions linked to it; set linkedOnly to keep only the linked ones. Pass nextBefore as before to continue. A manual note is not proof of customer contact. Private sources retain their separate access rules.",
    readOnly: true,
    input: z
      .object({
        entityId: id.describe("A contact, a company or a deal."),
        linkedOnly: z
          .boolean()
          .default(false)
          .describe("Companies and deals only: just interactions linked to the record."),
        limit: z.number().int().min(1).max(100).default(50),
        before: interactionCursor.optional(),
      })
      .strict(),
    output: interactionItems,
  },
  search_interactions: {
    title: "Search interactions",
    description:
      "Find interactions across the workspace, newest first, 50 per page. Filter by period, participant contact, company, kind, origin or words in a participant's name or the summary. A period is from (inclusive) to until (exclusive), at most 32 days; omit both for all time. Pass nextBefore as before to continue with the same filters.",
    readOnly: true,
    input: z
      .object({
        from: timestamp.optional(),
        until: timestamp.optional(),
        contactEntityId: id.optional().describe("Interactions this contact took part in."),
        companyEntityId: id
          .optional()
          .describe("Interactions with the company's affiliated contacts and linked to it."),
        kind: interactionFields.shape.kind.optional(),
        origin: z.enum(interactionOrigins).optional().describe(interactionOrigins.join(" | ")),
        search: z.string().trim().min(1).max(200).optional(),
        before: interactionCursor.optional(),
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
    targets: [{ field: "participants", access: "edit", type: "contact" }],
    creates: { field: "record.entityId", type: "contact_interaction" },
    title: "Record manual interaction",
    description:
      "Record an observed manual customer interaction and occurrence time. Use it when your owner tells you about a call, meeting, email or note; their request is the approval, so record it without asking again. List every contact who took part in participants: one meeting with three people is one interaction, not three. Do not copy private messages through this tool: it does not preserve message provenance or publication consent. Interactive turns only; no notifications or wakes.",
    readOnly: false,
    idempotent: true,
    input: mutations.createInteraction
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: recordResult,
  },
  update_interaction: {
    targets: [{ field: "entityId", access: "edit", type: "contact_interaction" }],
    title: "Update interaction",
    description:
      "Change only the fields you supply: participants, summary, kind, occurredAt or endedAt. participants replaces the whole list. Participants, kind and times change only on a manual interaction; a meeting or published message keeps them, and only its summary can change. Read it first with get_record. Interactive turns only; no notifications or wakes.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.updateInteraction
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: recordResult,
  },
  publish_interaction: {
    targets: [
      { field: "participants", access: "edit", type: "contact" },
      { field: "messageId", access: "message" },
    ],
    creates: { field: "record.entityId", type: "contact_interaction" },
    title: "Publish message as interaction",
    description:
      "Publish an owner-approved summary from a readable message with structured provenance. Your owner must approve the summary and its audience, everyone in the workspace, who can retain the summary after source access changes. A request from your owner in this turn to record this message is that approval. Set consentToContactAudience only with that approval. One message makes one interaction: a retry returns it and preserves later summary edits. Interactive turns only; does not wake agents.",
    readOnly: false,
    idempotent: true,
    input: mutations.publishInteraction.omit({ organizationId: true, action: true }).strict(),
    output: recordResult,
  },
  delete_interaction: {
    targets: [{ field: "entityId", access: "view", type: "contact_interaction" }],
    title: "Delete interaction",
    description:
      "Delete an interaction. You can delete interactions your owner wrote, or any interaction if your owner is an organization admin. Your owner approves every deletion: the call returns APPROVAL_PENDING, and the result arrives as a new item in a later turn. Do not retry it.",
    readOnly: false,
    destructive: true,
    approval: "owner",
    input: z.object({ requestId, entityId: id }).strict(),
    output: z.object({ deleted: z.literal(true), entityId: id }),
  },
} as const;
