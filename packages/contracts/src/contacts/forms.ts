import {
  companyFields,
  contactAffiliationFields,
  contactFields,
  contactIdentifierFields,
} from "./input.ts";
import { z } from "zod";

const company = companyFields.shape;
const companyWebsite = company.website.unwrap().unwrap();
const contact = contactFields.shape;
const identifier = contactIdentifierFields.shape;
const affiliation = contactAffiliationFields.shape;
const emailSchema = z.email();

export const companyFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a company name.").max(company.name.maxLength!),
  website: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || companyWebsite.safeParse(value).success,
      "Enter a complete link, like https://example.com.",
    ),
  domain: company.domain.unwrap().unwrap(),
  summary: company.summary.unwrap(),
});

type CompanyFormValues = z.input<typeof companyFormSchema>;

export function toCompanyFields(values: CompanyFormValues) {
  return {
    name: values.name.trim(),
    website: values.website.trim() || null,
    domain: values.domain.trim() || null,
    summary: values.summary.trim(),
  };
}

export const contactFormSchema = z.object({
  name: z.string().trim().min(1, "Enter a contact name.").max(contact.displayName.maxLength!),
  summary: contact.notes.unwrap().unwrap(),
});

type ContactFormValues = z.input<typeof contactFormSchema>;

export function toContactFields(values: ContactFormValues) {
  return { displayName: values.name.trim(), notes: values.summary.trim() || null };
}

const identifierValue = z.string().trim().max(identifier.value.maxLength!);

export const contactIdentifierFormSchema = z
  .object({
    type: identifier.type,
    value: identifierValue,
    label: z.string().trim().max(identifier.label.unwrap().unwrap().maxLength!),
  })
  .superRefine(({ type, value }, context) => {
    if (!value)
      context.addIssue({
        code: "custom",
        path: ["value"],
        message: type === "email" ? "Enter an email address." : "Enter a phone number.",
      });
    else if (type === "email" && !emailSchema.safeParse(value).success)
      context.addIssue({
        code: "custom",
        path: ["value"],
        message: "Enter a complete email address, like name@company.com.",
      });
  });

export type ContactIdentifierFormValues = z.input<typeof contactIdentifierFormSchema>;

export function toContactIdentifierFields(
  values: ContactIdentifierFormValues,
  extension: string | null,
) {
  return {
    type: values.type,
    value: values.value.trim(),
    label: values.label.trim() || null,
    extension: values.type === "phone" ? extension : null,
  };
}

export const affiliationFormSchema = z.object({
  companyId: affiliation.companyEntityId,
  title: affiliation.title.unwrap(),
});
