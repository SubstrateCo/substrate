import { companyChanges, companyWrite, contactsList } from "../../contacts/input.ts";
import { companyRecord } from "./customer-results.ts";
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

const companyBatchResult = compactRecordBatchResult(
  z.object({ record: companyRecord, extensions: scalarExtensionResult.optional() }),
);
const mutations = byAction([...companyWrite.options]);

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
    creates: { field: "records[].recordId", compactField: "recordIds[]", type: "company" },
    title: "Create companies",
    description:
      "Create 1–100 customer businesses in one atomic call, not workspace organizations. Everyone in the workspace can read and edit companies. When a company comes from a message, set its sourceMessageId to keep that message as its source; your owner's request in this turn to add it is the approval. Search with list_companies first. Results follow input order, with each full result in detail by default. Set returning: 'ids' for ordered recordIds and empty records, without loading final details.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        returning: recordBatchReturning,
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
      "Update 1–100 distinct companies in one atomic call. Supply updates with recordId and changes per company, or recordIds and changes to apply the same changes to every company; do not mix the forms. Only supplied fields change. Results follow input order. Set returning: 'ids' for ordered recordIds and empty records instead of full detail.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: recordUpdates(
      z.strictObject({
        ...companyChanges.shape,
        extensions: scalarExtensionWrite.optional(),
      }),
      { returning: recordBatchReturning },
    ),
    output: companyBatchResult,
  },
} as const;
