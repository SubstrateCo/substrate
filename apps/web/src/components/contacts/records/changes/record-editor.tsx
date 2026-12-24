import {
  companyFormSchema,
  contactFormSchema,
  toCompanyFields,
  toContactFields,
} from "@substrate/contracts/contacts/forms";
import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState, type ComponentProps } from "react";

import { singularLabels, type ContactKind } from "../record-kinds";
import { useRecordFields } from "../use-record-fields";
import type { getCompany, getContact } from "@/api/contacts/requests";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCompanyMutation, useContactMutation } from "@/queries/contacts/mutations";
import { z } from "zod";

type CompanyEditorRecord = Pick<
  Awaited<ReturnType<typeof getCompany>>["company"],
  "entityId" | "name" | "website" | "domain" | "summary"
>;
type ContactEditorRecord = Pick<
  Awaited<ReturnType<typeof getContact>>["profile"],
  "entityId" | "displayName" | "notes"
>;
export type EditorRecord =
  | { kind: "companies"; record?: CompanyEditorRecord }
  | { kind: "contacts"; record?: ContactEditorRecord };

type RecordCreate = Extract<
  CompanyWrite | ContactWrite,
  { action: "createCompany" | "createContact" }
>;

type EditorProps = {
  onClose: () => void;
  onSaved?: (entityId: string) => void;
  onCreate?: (draft: RecordCreate) => void;
};

const validationLogic = revalidateLogic({ mode: "blur", modeAfterSubmission: "change" });
const nameFields: Record<ContactKind, { label: string; maxLength: number }> = {
  companies: { label: "Name", maxLength: 300 },
  contacts: { label: "Name", maxLength: 500 },
};

export function RecordEditor(props: EditorProps & EditorRecord) {
  if (props.kind === "companies") return <CompanyEditor {...props} />;
  return <ContactEditor {...props} />;
}

function changedFields<T extends Record<string, string | null>>(before: T, after: T) {
  const changes: Partial<T> = {};
  for (const key in after) {
    if (before[key] !== after[key]) changes[key] = after[key];
  }
  return changes;
}

function CompanyEditor({
  record: opened,
  onSaved,
  onCreate,
  onClose,
}: EditorProps & { record?: CompanyEditorRecord }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useCompanyMutation(organizationId);
  const { write, loading } = useRecordFields("company");
  const website = write("website");
  const domain = write("domain");
  const summary = write("summary");
  const [record] = useState(opened);
  const [requestId] = useState(() => crypto.randomUUID());
  const defaultValues = {
    name: record?.name ?? "",
    website: record?.website ?? "",
    domain: record?.domain ?? "",
    summary: record?.summary ?? "",
  };
  const visible = (value: typeof defaultValues) => ({
    name: value.name,
    website: website ? value.website : "",
    domain: domain ? value.domain : "",
    summary: summary ? value.summary : "",
  });
  const form = useForm({
    defaultValues,
    validationLogic,
    validators: {
      onDynamic: z.object({
        name: companyFormSchema.shape.name,
        website: website ? companyFormSchema.shape.website : z.string(),
        domain: domain ? companyFormSchema.shape.domain : z.string(),
        summary: summary ? companyFormSchema.shape.summary : z.string(),
      }),
    },
    onSubmit: ({ value }) => {
      if (loading) return;
      const fields = toCompanyFields(visible(value));
      const changes = changedFields(toCompanyFields(visible(defaultValues)), fields);
      if (record && !Object.keys(changes).length) return onClose();
      const input = record
        ? {
            action: "updateCompany" as const,
            organizationId,
            entityId: record.entityId,
            ...changes,
          }
        : {
            action: "createCompany" as const,
            organizationId,
            requestId,
            name: fields.name,
            ...changes,
          };
      if (input.action === "createCompany" && onCreate) return onCreate(input);
      mutation.mutate(input, {
        onSuccess: (result) => {
          onClose();
          if ("entityId" in result) onSaved?.(result.entityId);
        },
      });
    },
  });
  return (
    <RecordEditorDialog
      kind="companies"
      editing={Boolean(record)}
      pending={mutation.isPending || loading}
      error={mutation.error}
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => (
          <FormTextField field={field} id="contact-name" {...nameFields.companies} aria-required />
        )}
      </form.Field>
      {(website || domain) && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {website && (
            <form.Field name="website">
              {(field) => (
                <FormTextField
                  field={field}
                  id="contact-website"
                  label="Website"
                  type="url"
                  placeholder="https://example.com"
                />
              )}
            </form.Field>
          )}
          {domain && (
            <form.Field name="domain">
              {(field) => (
                <FormTextField
                  field={field}
                  id="contact-domain"
                  label="Domain"
                  placeholder="example.com"
                  maxLength={253}
                />
              )}
            </form.Field>
          )}
        </div>
      )}
      {summary && (
        <form.Field name="summary">
          {(field) => (
            <FormTextField
              field={field}
              id="contact-summary"
              label="Summary"
              multiline
              maxLength={20000}
            />
          )}
        </form.Field>
      )}
    </RecordEditorDialog>
  );
}

function ContactEditor({
  record: opened,
  onSaved,
  onCreate,
  onClose,
}: EditorProps & { record?: ContactEditorRecord }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useContactMutation(organizationId);
  const { write, loading } = useRecordFields("contact");
  const notes = write("notes");
  const [record] = useState(opened);
  const defaultValues = { name: record?.displayName ?? "", summary: record?.notes ?? "" };
  const form = useForm({
    defaultValues,
    validationLogic,
    validators: {
      onDynamic: notes ? contactFormSchema : contactFormSchema.extend({ summary: z.string() }),
    },
    onSubmit: ({ value }) => {
      if (loading) return;
      const fields = toContactFields(notes ? value : { ...value, summary: "" });
      const changes = changedFields(toContactFields(defaultValues), fields);
      if (!notes) delete changes.notes;
      if (record && !Object.keys(changes).length) return onClose();
      const input = record
        ? {
            action: "updateContact" as const,
            organizationId,
            entityId: record.entityId,
            ...changes,
          }
        : {
            action: "createContact" as const,
            organizationId,
            displayName: fields.displayName,
            ...changes,
          };
      if (input.action === "createContact" && onCreate) return onCreate(input);
      mutation.mutate(input, {
        onSuccess: (result) => {
          onClose();
          if ("entityId" in result) onSaved?.(result.entityId);
        },
      });
    },
  });
  return (
    <RecordEditorDialog
      kind="contacts"
      editing={Boolean(record)}
      pending={mutation.isPending || loading}
      error={mutation.error}
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => (
          <FormTextField field={field} id="contact-name" {...nameFields.contacts} aria-required />
        )}
      </form.Field>
      {notes && (
        <form.Field name="summary">
          {(field) => (
            <FormTextField
              field={field}
              id="contact-summary"
              label="Notes"
              multiline
              maxLength={20000}
            />
          )}
        </form.Field>
      )}
    </RecordEditorDialog>
  );
}

function RecordEditorDialog({
  kind,
  editing,
  ...dialog
}: Pick<
  ComponentProps<typeof FormDialog>,
  "pending" | "error" | "onClose" | "onSubmit" | "children"
> & { kind: ContactKind; editing: boolean }) {
  const singular = singularLabels[kind];
  let description = "Everyone in the workspace can read and edit it.";
  if (editing) description = "Update this record without changing its access.";
  return (
    <FormDialog
      title={editing ? `Edit ${singular}` : `New ${singular}`}
      description={description}
      {...dialog}
      saveLabel={editing ? "Save" : `Create ${singular}`}
      errorDescription="Couldn’t save this record. Refresh it and try again."
    />
  );
}
