import { recordListFields, workspaceInput } from "../workspace.ts";
import { z } from "zod";

export const contactsRecord = workspaceInput.extend({ entityId: z.uuid() });
export const contactsList = workspaceInput.extend(recordListFields);
const contactReference = workspaceInput.extend({ contactEntityId: z.uuid() });
export const contactIdentifierSearch = workspaceInput.extend({
  type: z.enum(["email", "phone"]),
  value: z.string().trim().min(1).max(1000),
  countryCode: z.string().length(2).optional(),
});
/** A short text field that may be left out or cleared. */
const optionalText = z.string().trim().min(1).max(1000).nullable().optional();
const webUrl = z.url({ protocol: /^https?$/ }).max(4000);
export const contactFields = z.object({
  displayName: z.string().trim().min(1).max(500),
  givenName: optionalText,
  familyName: optionalText,
  notes: z.string().max(50000).nullable().optional(),
});
const detailFields = {
  label: optionalText,
  isPrimary: z.boolean().optional(),
};
export const contactIdentifierFields = z.object({
  ...detailFields,
  type: contactIdentifierSearch.shape.type,
  value: contactIdentifierSearch.shape.value,
  extension: z
    .string()
    .regex(/^[0-9]+$/)
    .max(20)
    .nullable()
    .optional(),
  countryCode: contactIdentifierSearch.shape.countryCode,
});
export type ContactIdentifierType = z.output<typeof contactIdentifierFields>["type"];
const contactAddressFields = z.object({
  ...detailFields,
  streetAddress: optionalText,
  extendedAddress: optionalText,
  city: optionalText,
  region: optionalText,
  postalCode: optionalText,
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable()
    .optional(),
  formattedAddress: optionalText,
});
const contactUrlFields = z.object({
  ...detailFields,
  url: webUrl,
});
export const contactAffiliationFields = z.object({
  companyEntityId: z.uuid(),
  title: z.string().max(300).default(""),
  isPrimary: z.boolean().default(false),
});
export const contactWrite = z.discriminatedUnion("action", [
  workspaceInput.extend({ action: z.literal("createContact"), ...contactFields.shape }),
  contactsRecord.extend({ action: z.literal("updateContact"), ...contactFields.partial().shape }),
  contactReference.extend({ action: z.literal("addIdentifier"), ...contactIdentifierFields.shape }),
  contactReference.extend({
    action: z.literal("updateIdentifier"),
    id: z.uuid(),
    ...contactIdentifierFields.shape,
  }),
  contactReference.extend({ action: z.literal("removeIdentifier"), id: z.uuid() }),
  contactReference.extend({ action: z.literal("addAddress"), ...contactAddressFields.shape }),
  contactReference.extend({
    action: z.literal("updateAddress"),
    id: z.uuid(),
    ...contactAddressFields.shape,
  }),
  contactReference.extend({ action: z.literal("removeAddress"), id: z.uuid() }),
  contactReference.extend({ action: z.literal("addUrl"), ...contactUrlFields.shape }),
  contactReference.extend({
    action: z.literal("updateUrl"),
    id: z.uuid(),
    ...contactUrlFields.shape,
  }),
  contactReference.extend({ action: z.literal("removeUrl"), id: z.uuid() }),
  contactsRecord.extend({ action: z.literal("archive"), archived: z.boolean() }),
  contactReference.extend({
    action: z.literal("setAffiliation"),
    ...contactAffiliationFields.shape,
  }),
  contactReference.extend({ action: z.literal("removeAffiliation"), companyEntityId: z.uuid() }),
]);
export type ContactWrite = z.output<typeof contactWrite>;

/** A customer business. Its name is the entity title. */
export const companyFields = z.object({
  name: z.string().trim().min(1).max(300),
  website: webUrl.nullable().default(null),
  domain: z.string().trim().max(253).nullable().default(null),
  summary: z.string().max(20000).default(""),
});
export const companyChanges = z.strictObject({
  name: companyFields.shape.name.optional(),
  website: companyFields.shape.website.unwrap().optional(),
  domain: companyFields.shape.domain.unwrap().optional(),
  summary: companyFields.shape.summary.unwrap().optional(),
});
// Preserve omission through validation so the writer can distinguish defaults from explicit clears.
export const companyCreate = companyChanges.extend({ name: companyFields.shape.name });
export const companyWrite = z.discriminatedUnion("action", [
  workspaceInput.extend({
    action: z.literal("createCompany"),
    requestId: z.uuid().optional(),
    ...companyCreate.shape,
  }),
  contactsRecord
    .extend({ action: z.literal("updateCompany"), ...companyChanges.shape })
    .strict()
    .refine(
      ({ name, website, domain, summary }) =>
        name !== undefined ||
        website !== undefined ||
        domain !== undefined ||
        summary !== undefined,
      "Change at least one company field.",
    ),
  contactsRecord.extend({ action: z.literal("archive"), archived: z.boolean() }),
]);
export type CompanyWrite = z.output<typeof companyWrite>;

/** A bounded, source-backed replacement of the company's agent-maintained summary section. */
export const companyKnowledge = z.strictObject({
  expectedSummary: z.string().max(20000),
  sources: z
    .array(
      z.strictObject({
        interactionId: z.uuid(),
        expectedSummary: z.string().min(1).max(10000),
      }),
    )
    .min(1)
    .max(20),
  findings: z
    .array(
      z.strictObject({
        text: z.string().trim().min(1).max(500),
        status: z.enum(["current", "open", "resolved", "superseded"]),
        sourceInteractionIds: z.array(z.uuid()).min(1).max(20),
      }),
    )
    .min(1)
    .max(8),
});
export type CompanyKnowledge = z.output<typeof companyKnowledge>;

/** A record created from a message keeps the message as its source. */
export const messageRecordSource = workspaceInput.extend({
  messageId: z.uuid(),
  requestId: z.uuid(),
  consentToRecordAudience: z.literal(true),
  associate: z.boolean().default(false),
});
export const contactFromMessage = messageRecordSource
  .extend({ fields: contactFields.strict() })
  .strict();
