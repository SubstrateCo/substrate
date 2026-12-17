import {
  companyFormSchema,
  contactFormSchema,
  toCompanyFields,
  toContactFields,
} from "@substrate/contracts/contacts/forms";
import { dealFormSchema, toDealFields } from "@substrate/contracts/crm/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState, type ComponentProps } from "react";

import { singularLabels, type CrmKind } from "../record-kinds";
import type {
  CompanyEditorRecord,
  ContactEditorRecord,
  DealEditorRecord,
  EditorRecord,
  RecordCreate,
} from "./editor-records";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCompanyMutation, useContactMutation } from "@/queries/contacts/mutations";
import { useCrmMutation } from "@/queries/crm/mutations";
import { useActiveStages } from "@/queries/crm/stages";

type EditorProps = {
  onClose: () => void;
  onSaved?: (entityId: string) => void;
  onCreate?: (draft: RecordCreate) => void;
};

export function RecordEditor(props: EditorProps & EditorRecord) {
  if (props.kind === "companies") return <CompanyEditor {...props} />;
  if (props.kind === "contacts") return <ContactEditor {...props} />;
  return <DealEditor {...props} />;
}

const validationLogic = revalidateLogic({ mode: "blur", modeAfterSubmission: "change" });

function CompanyEditor({
  record: openedRecord,
  onSaved,
  onCreate,
  ...dialog
}: EditorProps & { record?: CompanyEditorRecord }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useCompanyMutation(organizationId);
  const [record] = useState(openedRecord);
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
      if (!record && onCreate) {
        onCreate({ action: "createCompany", requestId, ...fields });
        return;
      }
      mutation.mutate(
        record
          ? { action: "updateCompany", entityId: record.entityId, ...fields }
          : { action: "createCompany", requestId, ...fields },
        {
          onSuccess: (result) => {
            dialog.onClose();
            onSaved?.(result.entityId);
          },
        },
      );
    },
  });
  return (
    <RecordEditorDialog
      kind="companies"
      editing={!!record}
      pending={mutation.isPending}
      error={mutation.error}
      {...dialog}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => <RecordNameField kind="companies" field={field} />}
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
        {(field) => <RecordSummaryField label="Summary" field={field} />}
      </form.Field>
    </RecordEditorDialog>
  );
}

function ContactEditor({
  record: openedRecord,
  onSaved,
  onCreate,
  ...dialog
}: EditorProps & { record?: ContactEditorRecord }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useContactMutation(organizationId);
  const [record] = useState(openedRecord);
  const form = useForm({
    defaultValues: { name: record?.displayName ?? "", summary: record?.notes ?? "" },
    validationLogic,
    validators: { onDynamic: contactFormSchema },
    onSubmit: ({ value }) => {
      const fields = { organizationId, ...toContactFields(value) };
      if (!record && onCreate) {
        onCreate({ action: "createContact", ...fields });
        return;
      }
      mutation.mutate(
        record
          ? { action: "updateContact", entityId: record.entityId, ...fields }
          : { action: "createContact", ...fields },
        {
          onSuccess: (result) => {
            dialog.onClose();
            if ("entityId" in result) onSaved?.(result.entityId);
          },
        },
      );
    },
  });
  return (
    <RecordEditorDialog
      kind="contacts"
      editing={!!record}
      pending={mutation.isPending}
      error={mutation.error}
      {...dialog}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="name">
        {(field) => <RecordNameField kind="contacts" field={field} />}
      </form.Field>
      <form.Field name="summary">
        {(field) => <RecordSummaryField label="Notes" field={field} />}
      </form.Field>
    </RecordEditorDialog>
  );
}

const customerFields = [
  { name: "companyId", kind: "company", label: "Company", initial: "companyName" },
  { name: "contactId", kind: "contact", label: "Primary contact", initial: "primaryContactName" },
] as const;

function DealEditor({
  record: openedRecord,
  defaultCurrency,
  onSaved,
  onCreate,
  ...dialog
}: EditorProps & { record?: DealEditorRecord; defaultCurrency?: string | null }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useCrmMutation(organizationId);
  const [record] = useState(openedRecord);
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
      const fields = {
        organizationId,
        ...toDealFields(value),
        contactEntityIds: [...contactIds],
      };
      if (!record && onCreate) {
        onCreate({ action: "createDeal", requestId, ...fields });
        return;
      }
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
            dialog.onClose();
            if ("entityId" in result) onSaved?.(result.entityId);
          },
        },
      );
    },
  });
  return (
    // The pickers have no error slot, so a missing customer shows as the dialog error after submit.
    <form.Subscribe
      selector={(state) =>
        state.submissionAttempts > 0 ? state.fieldMeta.companyId?.errors[0]?.message : undefined
      }
    >
      {(customerError) => (
        <RecordEditorDialog
          kind="deals"
          editing={!!record}
          size="lg"
          pending={mutation.isPending}
          error={customerError ?? mutation.error}
          {...dialog}
          onSubmit={() => void form.handleSubmit()}
        >
          <form.Field name="title">
            {(field) => <RecordNameField kind="deals" field={field} />}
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
                      // The picker has no blur, so a choice revalidates the customer rule.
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
                onChange={(value) => field.handleChange(value)}
                onBlur={field.handleBlur}
                errors={field.state.meta.errors}
                options={stages}
                disabled={!!record}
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
            {(field) => <RecordSummaryField label="Summary" field={field} />}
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
> & {
  kind: CrmKind;
  editing: boolean;
}) {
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

type TextField = ComponentProps<typeof FormTextField>["field"];

const nameFields = {
  companies: { label: "Name", maxLength: 300 },
  contacts: { label: "Name", maxLength: 500 },
  deals: { label: "Title", maxLength: 300 },
} satisfies Record<CrmKind, { label: string; maxLength: number }>;

function RecordNameField({ kind, field }: { kind: CrmKind; field: TextField }) {
  return <FormTextField field={field} id="crm-name" {...nameFields[kind]} aria-required />;
}

function RecordSummaryField({ label, field }: { label: string; field: TextField }) {
  return <FormTextField field={field} id="crm-summary" label={label} multiline maxLength={20000} />;
}
