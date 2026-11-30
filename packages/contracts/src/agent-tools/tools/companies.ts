import { companyWrite, contactsList, contactWrite } from "../../contacts/input.ts";
import { recordLinks } from "./links.ts";
import { id, requestId } from "./shared.ts";
import { z } from "zod";

const record = z.record(z.string(), z.json());
export const companyRecordDetail = z.object({ record, linked: recordLinks });
const recordResult = z.object({ record: z.object({ entityId: id }).catchall(z.json()) });
const contactResult = z.object({
  record: record.describe("The full company record."),
});
const mutationSchemas = [...companyWrite.options, ...contactWrite.options];
type MutationSchemas = {
  [S in (typeof mutationSchemas)[number] as S["shape"]["action"]["value"]]: S;
};
// SAFETY: each union member is keyed by its own literal discriminator.
const mutations = Object.fromEntries(
  mutationSchemas.map((schema) => [schema.shape.action.value, schema]),
) as MutationSchemas;

/** Companies and which company a contact works at. They are core: every workspace has them. */
export const companyTools = {
  list_companies: {
    title: "List and search companies",
    description:
      "List or search readable customer companies by part of their name, ignoring case. A name or domain match is a candidate, not proof of identity. Search before you create a company. Pass nextAfterEntityId as afterEntityId with the same search and archived to continue.",
    readOnly: true,
    input: contactsList.omit({ organizationId: true }).strict(),
    output: z.object({ items: z.array(record), nextAfterEntityId: id.nullable() }),
  },
  create_company: {
    creates: { field: "record.entityId", type: "company" },
    title: "Create company",
    description:
      "Create a customer business, not a workspace organization. Everyone in the workspace can read and edit companies. Search with list_companies first. Interactive turns only. Does not publish a message, notify or wake an agent.",
    readOnly: false,
    idempotent: true,
    input: mutations.createCompany
      .omit({ organizationId: true, action: true })
      .extend({ requestId })
      .strict(),
    output: recordResult,
  },
  update_company: {
    targets: [{ field: "entityId", access: "edit", type: "company" }],
    title: "Update company",
    description:
      "Change only the company fields you supply; the others stay as they are. Interactive turns only; does not send outreach.",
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
      })
      .strict(),
    output: recordResult,
  },
  archive_company: {
    targets: [{ field: "entityId", access: "edit", type: "company" }],
    title: "Archive or restore company",
    description:
      "Archive a company, or restore it with archived false. An archived company keeps its history but takes no new links or affiliations. Needs edit access. Interactive turns only. Returns the company.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        entityId: id,
        archived: z.boolean().describe("true archives the company; false restores it."),
      })
      .strict(),
    output: z.object({ record }),
  },
  set_contact_affiliation: {
    targets: [
      { field: "contactEntityId", access: "edit", type: "contact" },
      { field: "companyEntityId", access: "edit", type: "company" },
    ],
    title: "Link a contact to a company",
    description:
      "Record that a contact works at or represents a company, with an optional job title. isPrimary true makes this the contact's primary company. Repeating it with a new title or isPrimary updates the link. Neither record may be archived. Interactive turns only. Returns the contact.",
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
      "Remove the link between a contact and a company. Neither record changes otherwise. Interactive turns only. Returns the contact.",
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
