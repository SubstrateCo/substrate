import {
  companyKnowledge,
  companyWrite,
  contactsList,
  contactWrite,
} from "../../contacts/input.ts";
import { companyRecord, contactDetail } from "./customer-results.ts";
import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { creationMetadata, creationMetadataInput } from "./object-metadata.ts";
import { batchTargets, recordBatch, recordBatchResult, recordUpdates } from "./record-batch.ts";
import { byAction, id, page, pageInput, queryInput, requestId } from "./shared.ts";
import { z } from "zod";

const contactResult = z.object({
  record: contactDetail.describe("The full contact record after the affiliation change."),
});
const mutations = byAction([...companyWrite.options, ...contactWrite.options]);
const company = mutations.updateCompany.shape;

/** Companies and which company a contact works at. They are core: every workspace has them. */
export const companyTools = {
  list_companies: {
    title: "List and search companies",
    description:
      "List or search customer companies by part of their name, ignoring case. A name or domain match is a candidate, not proof of identity. Search before you create a company. Set includeMetadata only for shared field definitions and scalar extension schema before creation, even when no records match.",
    readOnly: true,
    input: contactsList
      .omit({ organizationId: true, afterEntityId: true, search: true })
      .extend({
        cursor: pageInput.cursor,
        ...queryInput,
        ...creationMetadataInput,
      })
      .strict(),
    output: page(companyRecord).extend({ metadata: creationMetadata.optional() }),
  },
  create_companies: {
    targets: batchTargets("records", [{ field: "sourceMessageId", access: "message" }]),
    creates: { field: "records[].recordId", type: "company" },
    title: "Create companies",
    description:
      "Create 1–100 customer businesses in one atomic call, not workspace organizations. Everyone in the workspace can read and edit companies. When a company comes from a message, set its sourceMessageId to keep that message as its source; your owner's request in this turn to add it is the approval. Search with list_companies first. Results follow input order, with each full result in detail.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        records: recordBatch(
          mutations.createCompany
            .omit({ organizationId: true, action: true, requestId: true })
            .extend({
              sourceMessageId: id.optional().describe("The message the company comes from."),
              extensions: scalarExtensionWrite.optional(),
              associate: z
                .boolean()
                .default(false)
                .describe(
                  "With sourceMessageId: also link the message's discussion to the company.",
                ),
            })
            .strict(),
        ),
      })
      .strict(),
    output: recordBatchResult(
      z.object({ record: companyRecord, extensions: scalarExtensionResult.optional() }),
    ),
  },
  update_companies: {
    targets: batchTargets("updates", [
      { field: "recordId", access: "edit", type: "company" },
      {
        field: "changes.knowledge.sources[].interactionId",
        access: "view",
        type: "contact_interaction",
      },
      {
        field: "changes.knowledge.findings[].sourceInteractionIds[]",
        access: "view",
        type: "contact_interaction",
      },
    ]),
    title: "Update companies",
    description:
      "Update 1–100 distinct companies in one atomic call. Each update takes recordId and changes; only supplied fields change. For owner-requested knowledge maintenance, send knowledge instead of other changes for that company: at most 8 sourced current facts, open follow-ups or resolved/superseded conclusions from at most 20 interactions already linked to the company. Read the company and sources first; expectedSummary must match each current summary. This replaces only the Agent knowledge section, preserves other summary text, and refuses stale evidence. Everyone in the workspace can read it; never add private-message text. Preserve meaning and distinguish observations from completed work. Results follow input order.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: recordUpdates(
      z.strictObject({
        name: company.name.optional(),
        website: company.website.unwrap().optional(),
        domain: company.domain.unwrap().optional(),
        summary: company.summary.unwrap().optional(),
        knowledge: companyKnowledge.optional(),
        extensions: scalarExtensionWrite.optional(),
      }),
    ),
    output: recordBatchResult(
      z.object({ record: companyRecord, extensions: scalarExtensionResult.optional() }),
    ),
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
