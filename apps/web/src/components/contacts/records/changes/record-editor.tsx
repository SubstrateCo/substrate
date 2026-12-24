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
import type { getCompany, getContact } from "@/api/contacts/requests";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCompanyMutation, useContactMutation } from "@/queries/contacts/mutations";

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

function CompanyEditor({
  record: opened,
  onSaved,
  onCreate,
  onClose,
}: EditorProps & { record?: CompanyEditorRecord }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useCompanyMutation(organizationId);
  const [record] = useState(opened);
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: {
      name: record?.name ?? "",
      website: record?.website ?? "",
      domain: record?.domain ?? "",
      summary: record?.summary ?? "",
    },
    validationLogic,
    validators: { onDynamic: companyFormSchema },
    onSubmit: ({ value }) => {
      const { name, website, domain, summary } = toCompanyFields(value);
      const fields = {
        organizationId,
        name,
        ...(website !== (record?.website ?? null) && { website }),
        ...(domain !== (record?.domain ?? null) && { domain }),
        ...(summary !== (record?.summary ?? "") && { summary }),
      };
      if (!record && onCreate) return onCreate({ action: "createCompany", requestId, ...fields });
      mutation.mutate(
        record
          ? { action: "updateCompany", entityId: record.entityId, ...fields }
          : { action: "createCompany", requestId, ...fields },
        {
          onSuccess: (result) => {
            onClose();
            if ("entityId" in result) onSaved?.(result.entityId);
          },
        },
      );
    },
  });
  return (
    <RecordEditorDialog
      kind="companies"
      editing={Boolean(record)}
      pending={mutation.isPending}
      error={mutation.error}
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => (
          <FormTextField field={field} id="contact-name" {...nameFields.companies} aria-required />
        )}
      </form.Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
      </div>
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
  const [record] = useState(opened);
  const form = useForm({
    defaultValues: { name: record?.displayName ?? "", summary: record?.notes ?? "" },
    validationLogic,
    validators: { onDynamic: contactFormSchema },
    onSubmit: ({ value }) => {
      const { displayName, notes } = toContactFields(value);
      const fields = {
        organizationId,
        displayName,
        ...(notes !== (record?.notes ?? null) && { notes }),
      };
      if (!record && onCreate) return onCreate({ action: "createContact", ...fields });
      mutation.mutate(
        record
          ? { action: "updateContact", entityId: record.entityId, ...fields }
          : { action: "createContact", ...fields },
        {
          onSuccess: (result) => {
            onClose();
            if ("entityId" in result) onSaved?.(result.entityId);
          },
        },
      );
    },
  });
  return (
    <RecordEditorDialog
      kind="contacts"
      editing={Boolean(record)}
      pending={mutation.isPending}
      error={mutation.error}
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => (
          <FormTextField field={field} id="contact-name" {...nameFields.contacts} aria-required />
        )}
      </form.Field>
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
