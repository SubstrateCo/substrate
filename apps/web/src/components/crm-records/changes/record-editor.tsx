import {
  companyFormSchema,
  contactFormSchema,
  toCompanyFields,
  toContactFields,
} from "@substrate/contracts/contacts/forms";
import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";
import { dealFormSchema, toDealFields } from "@substrate/contracts/crm/forms";
import type { CrmWrite } from "@substrate/contracts/crm/input";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState, type ComponentProps } from "react";

import { singularLabels, type CrmKind } from "../record-kinds";
import type { getCompany, getContact } from "@/api/contacts/requests";
import type { getDeal } from "@/api/crm/requests";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCompanyMutation, useContactMutation } from "@/queries/contacts/mutations";
import { useCrmMutation } from "@/queries/crm/mutations";
import { useActiveStages } from "@/queries/crm/stages";

type CompanyEditorRecord = Pick<
  Awaited<ReturnType<typeof getCompany>>["company"],
  "entityId" | "name" | "website" | "domain" | "summary"
>;
type ContactEditorRecord = Pick<
  Awaited<ReturnType<typeof getContact>>["profile"],
  "entityId" | "displayName" | "notes"
>;
type DealEditorRecord = Pick<
  Awaited<ReturnType<typeof getDeal>>["deal"],
  | "entityId"
  | "title"
  | "companyEntityId"
  | "stageId"
  | "amount"
  | "currency"
  | "expectedCloseDate"
  | "summary"
  | "version"
> & {
  companyName?: string;
  contactEntityIds: string[];
  primaryContactEntityId: string | null;
  primaryContactName?: string;
};

export type EditorRecord =
  | { kind: "companies"; record?: CompanyEditorRecord }
  | { kind: "contacts"; record?: ContactEditorRecord }
  | { kind: "deals"; record?: DealEditorRecord; defaultCurrency?: string | null };

type RecordCreate = Extract<
  CompanyWrite | ContactWrite | CrmWrite,
  { action: "createCompany" | "createContact" | "createDeal" }
>;

type EditorProps = {
  onClose: () => void;
  onSaved?: (entityId: string) => void;
  onCreate?: (draft: RecordCreate) => void;
};

const validationLogic = revalidateLogic({ mode: "blur", modeAfterSubmission: "change" });
const nameFields: Record<CrmKind, { label: string; maxLength: number }> = {
  companies: { label: "Name", maxLength: 300 },
  contacts: { label: "Name", maxLength: 500 },
  deals: { label: "Title", maxLength: 300 },
};
const customerFields = [
  { name: "companyId", kind: "company", label: "Company", initial: "companyName" },
  { name: "contactId", kind: "contact", label: "Primary contact", initial: "primaryContactName" },
] as const;

export function RecordEditor(props: EditorProps & EditorRecord) {
  if (props.kind === "companies") return <CompanyEditor {...props} />;
  if (props.kind === "contacts") return <ContactEditor {...props} />;
  return <DealEditor {...props} />;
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
      const fields = { organizationId, ...toCompanyFields(value) };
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
          <FormTextField field={field} id="crm-name" {...nameFields.companies} aria-required />
        )}
      </form.Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <form.Field name="website">
          {(field) => (
            <FormTextField
              field={field}
              id="crm-website"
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
              id="crm-domain"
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
            id="crm-summary"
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
      const fields = { organizationId, ...toContactFields(value) };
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
          <FormTextField field={field} id="crm-name" {...nameFields.contacts} aria-required />
        )}
      </form.Field>
      <form.Field name="summary">
        {(field) => (
          <FormTextField field={field} id="crm-summary" label="Notes" multiline maxLength={20000} />
        )}
      </form.Field>
    </RecordEditorDialog>
  );
}

function DealEditor({
  record: opened,
  defaultCurrency,
  onSaved,
  onCreate,
  onClose,
}: EditorProps & { record?: DealEditorRecord; defaultCurrency?: string | null }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useCrmMutation(organizationId);
  const [record] = useState(opened);
  const { options: stages } = useActiveStages(organizationId, true);
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: {
      title: record?.title ?? "",
      companyId: record?.companyEntityId ?? "",
      contactId: record?.primaryContactEntityId ?? "",
      stageId: record?.stageId ?? stages.at(0)?.value ?? "",
      amount: record?.amount ?? "",
      currency: (record ? record.currency : defaultCurrency) ?? "",
      closeDate: record?.expectedCloseDate ?? "",
      summary: record?.summary ?? "",
    },
    validationLogic,
    validators: { onDynamic: dealFormSchema({ creating: !record }) },
    onSubmit: ({ value }) => {
      const contactIds = new Set(record?.contactEntityIds);
      if (value.contactId) contactIds.add(value.contactId);
      const fields = { organizationId, ...toDealFields(value), contactEntityIds: [...contactIds] };
      if (!record && onCreate) return onCreate({ action: "createDeal", requestId, ...fields });
      mutation.mutate(
        record
          ? {
              action: "updateDeal",
              entityId: record.entityId,
              expectedVersion: record.version,
              ...fields,
            }
          : { action: "createDeal", requestId, ...fields },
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
    <form.Subscribe
      selector={(state) =>
        state.submissionAttempts > 0 ? state.fieldMeta.companyId?.errors[0]?.message : undefined
      }
    >
      {(customerError) => (
        <RecordEditorDialog
          kind="deals"
          editing={Boolean(record)}
          size="lg"
          pending={mutation.isPending}
          error={customerError ?? mutation.error}
          onClose={onClose}
          onSubmit={() => void form.handleSubmit()}
        >
          <form.Field name="title">
            {(field) => (
              <FormTextField field={field} id="crm-name" {...nameFields.deals} aria-required />
            )}
          </form.Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {customerFields.map(({ name, kind, label, initial }) => (
              <form.Field key={name} name={name}>
                {(field) => (
                  <RecordPicker
                    kinds={[kind]}
                    label={label}
                    value={field.state.value}
                    onChange={(value) => {
                      field.handleChange(value);
                      field.handleBlur();
                    }}
                    initialLabel={record?.[initial]}
                  />
                )}
              </form.Field>
            ))}
          </div>
          <form.Field name="stageId">
            {(field) => (
              <SelectField
                label="Stage"
                value={field.state.value}
                onChange={field.handleChange}
                onBlur={field.handleBlur}
                errors={field.state.meta.errors}
                options={stages}
                disabled={Boolean(record)}
              />
            )}
          </form.Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <form.Field name="amount">
              {(field) => (
                <FormTextField field={field} id="crm-amount" label="Amount" inputMode="decimal" />
              )}
            </form.Field>
            <form.Field name="currency">
              {(field) => (
                <FormTextField
                  field={field}
                  id="crm-currency"
                  label="Currency"
                  maxLength={3}
                  placeholder="Not set"
                  description="Used only when an amount is entered."
                />
              )}
            </form.Field>
            <form.Field name="closeDate">
              {(field) => (
                <DateField
                  label="Expected close"
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  errors={field.state.meta.errors}
                />
              )}
            </form.Field>
          </div>
          <form.Field name="summary">
            {(field) => (
              <FormTextField
                field={field}
                id="crm-summary"
                label="Summary"
                multiline
                maxLength={20000}
              />
            )}
          </form.Field>
        </RecordEditorDialog>
      )}
    </form.Subscribe>
  );
}

function RecordEditorDialog({
  kind,
  editing,
  ...dialog
}: Pick<
  ComponentProps<typeof FormDialog>,
  "pending" | "error" | "onClose" | "onSubmit" | "children" | "size"
> & { kind: CrmKind; editing: boolean }) {
  const singular = singularLabels[kind];
  let description = "Everyone in the workspace can read and edit it.";
  if (editing) description = "Update this record without changing its access.";
  else if (kind === "deals")
    description =
      "Records start with your access. Linking a customer does not share either record.";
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
