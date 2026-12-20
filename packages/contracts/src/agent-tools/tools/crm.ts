import { crmList, crmWrite } from "../../crm/input.ts";
import { crmRecordKinds } from "../../crm/records.ts";
import { currencyCode } from "../../crm/report-input.ts";
import { companyRecord, contactListItem, dealRecord } from "./customer-results.ts";
import { scalarExtensionResult, scalarExtensionWrite } from "./extensions.ts";
import { creationMetadata } from "./object-metadata.ts";
import { byAction, id, jsonRecord, page, pageInput, requestId, type ToolTarget } from "./shared.ts";
import { z } from "zod";

const kind = z.enum(crmRecordKinds);
const mutations = byAction(crmWrite.options);

/** The company and contacts a deal names. */
const dealRelations: readonly ToolTarget[] = [
  { field: "companyEntityId", access: "view", type: "company" },
  { field: "contactEntityIds[]", access: "view", type: "contact" },
  { field: "primaryContactEntityId", access: "view", type: "contact" },
];
const currency = currencyCode.nullable();
const settings = z.object({ defaultCurrency: currency }).catchall(z.json());

export const crmTools = {
  get_crm_setup: {
    title: "Read CRM pipeline and defaults",
    description:
      "Read the pipeline's stages with their stable IDs, and the organization's CRM defaults. Outcomes open, won and lost are separate from stages. defaultCurrency null means unset, not USD; use a configured currency only for a new deal with an amount and no stated currency. Set includeMetadata only for shared deal fields and scalar extension schema before creation.",
    readOnly: true,
    input: z.strictObject({ includeMetadata: z.boolean().optional() }),
    output: z.object({
      stages: z.array(jsonRecord),
      settings,
      metadata: creationMetadata.optional(),
    }),
  },
  update_crm_settings: {
    title: "Update organization CRM defaults",
    description:
      "Set or clear the organization's default currency. Only on your owner's explicit request; your owner must be an organization admin. It changes no existing deal.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.updateSettings
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: z.object({ settings }),
  },
  list_crm_records: {
    title: "List and search CRM records",
    description:
      "List or search customer companies, contacts and deals. Leave kind out to search all three at once: use that to find a customer by name, or to check that nothing exists before you create records. Each item then says its kind. Deals include their stage name. To narrow deals, set stageId, outcome, ownerActorId, companyEntityId, closeFrom or closeBefore: any of them returns deals only, and they combine with AND. For open deals that close this month, set outcome open with closeFrom and closeBefore. A name or domain match is not identity proof. Paging needs a kind or a deal filter.",
    readOnly: true,
    input: crmList
      .omit({ organizationId: true, afterEntityId: true })
      .extend({
        kind: kind
          .optional()
          .describe("Omit to search companies, contacts and deals in one call, one page of each."),
        stageId: id.optional().describe("Deals only: in this stage, from get_crm_setup."),
        outcome: mutations.transitionDeal.shape.outcome
          .optional()
          .describe("Deals only: open | won | lost."),
        ownerActorId: z
          .union([id, z.literal("owner")])
          .optional()
          .describe('Deals only: owned by this person. "owner" for your owner, or an actor ID.'),
        companyEntityId: id.optional().describe("Deals only: with this company."),
        closeFrom: z.iso
          .date()
          .optional()
          .describe("Deals only: expected close date on or after this day (YYYY-MM-DD)."),
        closeBefore: z.iso
          .date()
          .optional()
          .describe("Deals only: expected close date before this day (YYYY-MM-DD)."),
        cursor: pageInput.cursor,
      })
      .strict(),
    output: page(z.union([companyRecord, contactListItem, dealRecord])),
  },
  create_crm_deal: {
    targets: [...dealRelations, { field: "sourceMessageId", access: "message" }],
    creates: { field: "record.entityId", type: "deal" },
    title: "Create CRM deal",
    description:
      "Create a specific sales pursuit with a company or participant contact. Read get_crm_setup for stageId, and for the default currency only when you have an amount without a currency; never assume USD. Keep unknown amounts and dates null; amount and currency go together. When the deal comes from a message, set sourceMessageId to keep it as the deal's source; your owner's request in this turn to create it is the approval. Search for an existing deal first.",
    readOnly: false,
    idempotent: true,
    input: mutations.createDeal
      .omit({ organizationId: true, action: true, requestId: true })
      .extend({
        requestId,
        sourceMessageId: id.optional().describe("The message the deal comes from."),
        extensions: scalarExtensionWrite.optional(),
        associate: z
          .boolean()
          .default(false)
          .describe("With sourceMessageId: also link the message's discussion to the deal."),
      })
      .strict(),
    output: z.object({ record: dealRecord, extensions: scalarExtensionResult.optional() }),
  },
  update_crm_deal: {
    targets: [{ field: "entityId", access: "edit", type: "deal" }, ...dealRelations],
    shows: [{ field: "record.companyEntityId", type: "company" }],
    title: "Update CRM deal, its stage or outcome",
    description:
      "Change only the deal fields you supply. contactEntityIds, when supplied, is the whole new list of contacts. Set stageId from get_crm_setup to move the deal, and outcome won or lost to close it, or open to reopen it; leave stageId out to keep the stage when you only close the deal. Needs the expectedVersion from a deal read or list. Returns record.entityId and record.version for the next update. On a conflict, read again; do not overwrite blindly.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        entityId: id,
        expectedVersion: z.number().int().min(1),
        extensions: scalarExtensionWrite.optional(),
        title: z.string().trim().min(1).max(300).optional(),
        companyEntityId: id.nullable().optional(),
        contactEntityIds: z
          .array(id)
          .max(100)
          .optional()
          .describe("Replaces all contacts of the deal. Omit to keep them."),
        primaryContactEntityId: id.nullable().optional(),
        amount: z
          .string()
          .regex(/^\d{1,15}(\.\d{1,4})?$/)
          .nullable()
          .optional()
          .describe("A decimal number as text, such as 78000. Null for unknown."),
        currency: currency.optional(),
        expectedCloseDate: z.iso.date().nullable().optional(),
        summary: z.string().max(20000).optional(),
        stageId: id.optional().describe("Move the deal to this stage. Omit to keep the stage."),
        outcome: mutations.transitionDeal.shape.outcome
          .optional()
          .describe("won or lost closes the deal; open reopens it. Omit to keep the outcome."),
        lostReason: z
          .string()
          .max(2000)
          .nullable()
          .optional()
          .describe("Why a lost deal was lost, when someone said."),
      })
      .strict(),
    output: z.object({ record: dealRecord, extensions: scalarExtensionResult.optional() }),
  },
  assign_crm_owner: {
    targets: [{ field: "entityId", access: "edit", type: "deal", replay: false }],
    title: "Change CRM deal owner",
    description:
      "Make a person responsible for a deal. Read the deal first and pass its current ownerActorEntityId as expectedOwnerActorEntityId and its version as expectedVersion. accessDecision require_existing_access fails unless the person can already read the deal; keep_restricted assigns without sharing. Only people, never agents.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.assignOwner
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: z.object({ entityId: id, ownerActorEntityId: id }),
  },
} as const;
