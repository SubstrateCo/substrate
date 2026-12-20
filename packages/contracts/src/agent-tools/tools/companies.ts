import {
  companyKnowledge,
  companyWrite,
  contactsList,
  contactWrite,
} from "../../contacts/input.ts";
import { companyRecord, contactDetail } from "./customer-results.ts";
import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { creationMetadata } from "./object-metadata.ts";
import { byAction, id, page, pageInput, requestId } from "./shared.ts";
import { z } from "zod";

const contactResult = z.object({
  record: contactDetail.describe("The full contact record after the affiliation change."),
});
const mutations = byAction([...companyWrite.options, ...contactWrite.options]);

/** Companies and which company a contact works at. They are core: every workspace has them. */
export const companyTools = {
  list_companies: {
    title: "List and search companies",
    description:
      "List or search customer companies by part of their name, ignoring case. A name or domain match is a candidate, not proof of identity. Search before you create a company. Set includeMetadata only for shared field definitions and scalar extension schema before creation, even when no records match.",
    readOnly: true,
    input: contactsList
      .omit({ organizationId: true, afterEntityId: true })
      .extend({
        cursor: pageInput.cursor,
        includeMetadata: z.boolean().optional(),
      })
      .strict(),
    output: page(companyRecord).extend({ metadata: creationMetadata.optional() }),
  },
  create_company: {
    targets: [{ field: "sourceMessageId", access: "message" }],
    creates: { field: "record.entityId", type: "company" },
    title: "Create company",
    description:
      "Create a customer business, not a workspace organization. Everyone in the workspace can read and edit companies. When the company comes from a message, set sourceMessageId to keep that message as its source; your owner's request in this turn to add it is the approval. Search with list_companies first.",
    readOnly: false,
    idempotent: true,
    input: mutations.createCompany
      .omit({ organizationId: true, action: true })
      .extend({
        requestId,
        sourceMessageId: id.optional().describe("The message the company comes from."),
        extensions: scalarExtensionWrite.optional(),
        associate: z
          .boolean()
          .default(false)
          .describe("With sourceMessageId: also link the message's discussion to the company."),
      })
      .strict(),
    output: z.object({ record: companyRecord, extensions: scalarExtensionResult.optional() }),
  },
  update_company: {
    targets: [
      { field: "entityId", access: "edit", type: "company" },
      { field: "knowledge.sources[].interactionId", access: "view", type: "contact_interaction" },
      {
        field: "knowledge.findings[].sourceInteractionIds[]",
        access: "view",
        type: "contact_interaction",
      },
    ],
    title: "Update company",
    description:
      "Change only the company fields you supply. For owner-requested knowledge maintenance, send knowledge instead of other changes: at most 8 sourced current facts, open follow-ups or resolved/superseded conclusions from at most 20 interactions already linked to the company. Read the company and sources first; expectedSummary must match each current summary. This replaces only the Agent knowledge section, preserves other summary text, and refuses stale evidence. Everyone in the workspace can read it; never add private-message text. The model must preserve meaning and distinguish observations from completed work.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        entityId: id,
        name: z.string().trim().min(1).max(300).optional(),
        website: z
          .url({ protocol: /^https?$/ })
          .max(4000)
          .nullable()
          .optional(),
        domain: z.string().trim().max(253).nullable().optional(),
        summary: z.string().max(20000).optional(),
        knowledge: companyKnowledge.optional(),
        extensions: scalarExtensionWrite.optional(),
      })
      .strict(),
    output: z.object({ record: companyRecord, extensions: scalarExtensionResult.optional() }),
  },
  set_contact_affiliation: {
    targets: [
      { field: "contactEntityId", access: "edit", type: "contact" },
      { field: "companyEntityId", access: "edit", type: "company" },
    ],
    title: "Link a contact to a company",
    description:
      "Record that a contact works at or represents a company, with an optional job title. isPrimary true makes this the contact's primary company. Repeating it with a new title or isPrimary updates the link. Neither record may be archived. Returns the contact.",
    readOnly: false,
    idempotent: true,
    input: mutations.setAffiliation
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: contactResult,
  },
  remove_contact_affiliation: {
    targets: [
      { field: "contactEntityId", access: "edit", type: "contact" },
      { field: "companyEntityId", access: "edit", type: "company" },
    ],
    title: "Unlink a contact from a company",
    description: "Remove the link between a contact and a company. Returns the contact.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.removeAffiliation
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: contactResult,
  },
} as const;
