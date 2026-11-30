import { crmList, crmWrite } from "../../crm/input.ts";
import { recordLinks } from "./links.ts";
import { id, requestId, type ToolTarget } from "./shared.ts";
import { taskResult } from "./tasks.ts";
import { z } from "zod";

const kind = z.enum(["company", "contact", "deal"]);
/** Companies and contacts are core records with their own tools; CRM makes companies and deals from messages. */
const fromMessageKind = z.enum(["company", "deal"]);
const record = z.record(z.string(), z.json());
export const crmRecordDetail = z.object({ record, linked: recordLinks });
const recordResult = z.object({ record: z.object({ entityId: id }).catchall(z.json()) });
const mutationSchemas = crmWrite.options;
type MutationSchemas = {
  [S in (typeof mutationSchemas)[number] as S["shape"]["action"]["value"]]: S;
};
// SAFETY: each union member is keyed by its own literal discriminator.
const mutations = Object.fromEntries(
  mutationSchemas.map((schema) => [schema.shape.action.value, schema]),
) as MutationSchemas;
/** The company and contacts a deal names. */
const dealRelations: readonly ToolTarget[] = [
  { field: "companyEntityId", access: "view", type: "company" },
  { field: "contactEntityIds[]", access: "view", type: "contact" },
  { field: "primaryContactEntityId", access: "view", type: "contact" },
];

export const crmTools = {
  create_crm_from_message: {
    targets: [{ field: "messageId", access: "message" }],
    creates: { field: "entityId" },
    title: "Create CRM record from a message",
    description:
      "Create a confirmed new company or deal from a readable same-organization message, preserving structured provenance. For a person, use create_contact_from_message. Search for existing records first. Your owner must approve the fields and the record-reader audience before you set consentToRecordAudience; a request from your owner in this turn to create this record from this message is that approval. associate additionally links the discussion without widening access. Returns the current public record projection. Interactive turns only; no outreach or agent wakes.",
    readOnly: false,
    idempotent: true,
    // One flat object: some MCP clients show no fields for a tool whose input is a union. The
    // server checks fields against the kind with crmFromMessage.
    input: z
      .object({
        kind: fromMessageKind,
        messageId: id,
        requestId,
        consentToRecordAudience: z.literal(true),
        associate: z.boolean().default(false).describe("Also link the discussion to the record."),
        fields: z
          .record(z.string(), z.json())
          .describe(
            "The new record, with the fields of the matching create tool. company: name, website, domain, summary. deal: title, stageId, companyEntityId, contactEntityIds, primaryContactEntityId, amount, currency, expectedCloseDate, summary.",
          ),
      })
      .strict(),
    output: z.object({ entityId: id, entityType: fromMessageKind, record }),
  },
  get_crm_settings: {
    title: "Read organization CRM defaults",
    description:
      "Read this organization's CRM defaults without initializing or changing settings. defaultCurrency null means unset, not USD. Use a configured currency only for a new deal without an explicit override; never default an amount or close date or convert existing deals.",
    readOnly: true,
    input: z.object({}).strict(),
    output: z.object({
      settings: z
        .object({
          defaultCurrency: z
            .string()
            .regex(/^[A-Z]{3}$/)
            .nullable(),
        })
        .catchall(z.json()),
    }),
  },
  update_crm_settings: {
    title: "Update organization CRM defaults",
    description:
      "Set or clear the organization's default currency. Requires the authenticated owner's current organization-admin capability and an interactive request. Does not change any existing deal, amount or close date. Do not change defaults merely to complete one deal.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.updateSettings
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: z.object({
      settings: z
        .object({
          defaultCurrency: z
            .string()
            .regex(/^[A-Z]{3}$/)
            .nullable(),
        })
        .catchall(z.json()),
    }),
  },
  create_crm_follow_up: {
    targets: [
      {
        field: "entityId",
        access: "edit",
        type: ["company", "contact", "deal", "contact_interaction"],
      },
      // The task can move to another project; a replay checks the task.
    ],
    creates: { field: "id", type: "task" },
    title: "Create connected CRM follow-up",
    description:
      "Create an existing-domain task from an editable CRM record, preserving structured source and contextual links. Requires an accessible project and your owner's approval of the task text for that project's readers; a request from your owner in this turn for this follow-up is that approval. dueDate is YYYY-MM-DD, not a time or reminder. Set consentToTaskAudience only with that approval. Interactive turns only; no email or calendar invite.",
    readOnly: false,
    idempotent: true,
    input: mutations.createFollowUp.omit({ organizationId: true, action: true }).strict(),
    output: taskResult,
  },
  list_crm_records: {
    title: "List and search CRM records",
    description:
      "List or search readable customer companies, contacts and deals. Leave kind out to search all three at once: use that to find a customer by name, or to check that nothing exists before you create records. Each item then says its kind. Deals include their stage name. A name or domain match is not identity proof. Paging needs a kind: pass nextAfterEntityId as afterEntityId with the same kind, search and archived. Open any result with get_record.",
    readOnly: true,
    input: crmList
      .omit({ organizationId: true })
      .extend({
        kind: kind
          .optional()
          .describe("Omit to search companies, contacts and deals in one call, one page of each."),
      })
      .strict(),
    output: z.object({ items: z.array(record), nextAfterEntityId: id.nullable() }),
  },
  get_crm_pipeline: {
    title: "Read CRM pipeline",
    description:
      "Read the current pipeline's stable stage IDs. Outcomes open, won and lost are separate from stage labels.",
    readOnly: true,
    input: z.object({}).strict(),
    output: z.object({ stages: z.array(record) }),
  },
  create_crm_deal: {
    targets: dealRelations,
    creates: { field: "record.entityId", type: "deal" },
    title: "Create CRM deal",
    description:
      "Create a specific sales pursuit with a company or participant contact. Read the pipeline for stageId. Call get_crm_settings only when you have an amount without a currency. Explicit currency overrides win; null default means unset, never assume USD. Keep unknown amounts and dates null; amount and currency must be supplied together. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    input: mutations.createDeal
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: recordResult,
  },
  update_crm_deal: {
    targets: [{ field: "entityId", access: "edit", type: "deal" }, ...dealRelations],
    title: "Update CRM deal",
    description:
      "Change only the deal fields you supply; the others stay as they are. contactEntityIds, when supplied, is the whole new list of contacts. Needs the expectedVersion from a deal read or list. On conflict read again; do not overwrite blindly. Use transition_crm_deal for the stage and for outcomes. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        entityId: id,
        expectedVersion: z.number().int().min(1),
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
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .nullable()
          .optional(),
        expectedCloseDate: z.iso.date().nullable().optional(),
        summary: z.string().max(20000).optional(),
      })
      .strict(),
    output: recordResult,
  },
  transition_crm_deal: {
    targets: [{ field: "entityId", access: "edit", type: "deal" }],
    shows: [{ field: "record.companyEntityId", type: "company" }],
    title: "Change CRM deal stage or outcome",
    description:
      "Move a deal, close it won/lost, or explicitly reopen it with outcome open. Use the expectedVersion from a deal read or list. Leave stageId out to keep the current stage, as when you only mark a deal won or lost; set it from get_crm_pipeline to move the deal. On conflict reread and review. Interactive turns only; does not wake an agent.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.transitionDeal
      .omit({ organizationId: true, action: true })
      .extend({ stageId: id.optional().describe("Omit to keep the deal's current stage.") })
      .strict(),
    output: recordResult,
  },
  archive_crm_record: {
    targets: [{ field: "entityId", access: "edit", type: "deal" }],
    title: "Archive or restore CRM deal",
    description:
      "Archive a deal, or restore it with archived false. Archive a company with archive_company and a contact with archive_contact. An archived deal keeps its history but takes no new links. Needs edit access. Interactive turns only. Returns the deal.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        entityId: id,
        archived: z.boolean().describe("true archives the deal; false restores it."),
      })
      .strict(),
    output: z.object({ record }),
  },
  assign_crm_owner: {
    targets: [{ field: "entityId", access: "edit", type: "deal", replay: false }],
    title: "Change CRM deal owner",
    description:
      "Make a person responsible for a deal. Read the deal first and pass its current ownerActorEntityId as expectedOwnerActorEntityId and its version as expectedVersion. accessDecision require_existing_access fails unless the person can already read the deal; keep_restricted assigns without sharing. Only people, never agents. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.assignOwner
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: z.object({ entityId: id, ownerActorEntityId: id }),
  },
  share_crm_record: {
    targets: [{ field: "entityId", access: "owner", type: "deal", replay: false }],
    title: "Share CRM deal",
    description:
      "Give a person view, comment, edit or owner access to a deal, or change their level. Everyone in the workspace already reads companies and contacts. Only people, never agents. Needs owner access. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    input: mutations.share
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: z.object({ entityId: id }),
  },
  revoke_crm_access: {
    targets: [{ field: "entityId", access: "owner", type: "deal", replay: false }],
    title: "Remove CRM deal access",
    description:
      "Remove a person's direct access to a deal. The last owner cannot be removed. Needs owner access. Interactive turns only.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: mutations.revoke
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: z.object({ entityId: id }),
  },
  list_crm_follow_ups: {
    title: "List a CRM record's open follow-ups",
    description:
      "List open tasks linked to a company, contact or deal that you can read, earliest due date first, with the next dated one as nextAction. Use get_record for a task in full.",
    readOnly: true,
    input: z.object({ entityId: id }).strict(),
    output: z.object({
      tasks: z.array(
        z.object({
          entityId: id,
          projectEntityId: id,
          title: z.string(),
          status: z.string(),
          dueDate: z.iso.date().nullable(),
          assigneeActorEntityId: id.nullable(),
        }),
      ),
      nextAction: z.object({ entityId: id, dueDate: z.iso.date().nullable() }).nullable(),
    }),
  },
} as const;
