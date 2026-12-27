import { companyChanges, companyWrite, contactsList, contactWrite } from "../../contacts/input.ts";
import { companyRecord, contactDetail } from "./customer-results.ts";
import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { creationMetadata, creationMetadataInput } from "./object-metadata.ts";
import { batchTargets, recordBatch, recordBatchResult, recordUpdates } from "./record-batch.ts";
import { byAction, id, page, pageInput, queryInput, requestId } from "./shared.ts";
import { z } from "zod";

const contactResult = z.object({
  record: contactDetail.describe("The full contact record after the affiliation change."),
});
const companyBatchResult = recordBatchResult(
  z.object({ record: companyRecord, extensions: scalarExtensionResult.optional() }),
);
const mutations = byAction([...companyWrite.options, ...contactWrite.options]);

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
    output: companyBatchResult,
  },
  update_companies: {
    targets: batchTargets("updates", [{ field: "recordId", access: "edit", type: "company" }]),
    title: "Update companies",
    description:
      "Update 1–100 distinct companies in one atomic call. Supply updates with recordId and changes per company, or recordIds and changes to apply the same changes to every company; do not mix the forms. Only supplied fields change. Results follow input order.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: recordUpdates(
      z.strictObject({
        ...companyChanges.shape,
        extensions: scalarExtensionWrite.optional(),
      }),
    ),
    output: companyBatchResult,
  },
  set_contact_affiliation: {
    targets: [
      { field: "contactEntityId", access: "edit", type: "contact" },
      { field: "companyEntityId", access: "edit", type: "company" },
    ],
    title: "Link a contact to a company",
    description:
      "Record that a contact works at or represents a company, with an optional job title. Prefer update_contacts with changes.affiliations for several links or contacts in one atomic call. isPrimary true makes this the contact's primary company. Repeating it with a new title or isPrimary updates the link. Neither record may be archived. Returns the contact.",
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
    description:
      "Remove the link between a contact and a company. Prefer update_contacts with changes.affiliations for several links or contacts in one atomic call. Returns the contact.",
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
