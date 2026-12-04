import {
  companyFormSchema,
  contactFormSchema,
  toCompanyFields,
  toContactFields,
} from "@substrate/contracts/contacts/forms";
import { dealFormSchema, toDealFields } from "@substrate/contracts/crm/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useState, type ComponentProps, type ReactNode } from "react";

import { singularLabels, type CrmKind } from "../record-kinds";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { DateField } from "@/components/forms/date-field";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useActiveStages } from "@/queries/crm/stages";
import type { RecordWrite } from "@/queries/records/mutations";

export type RecordDraft = Partial<
  ReturnType<typeof toCompanyFields> &
    ReturnType<typeof toContactFields> &
    ReturnType<typeof toDealFields>
> & {
  entityId: string;
  companyName?: string;
  version?: number;
  contactEntityIds?: string[];
  primaryContactName?: string;
};

type EditorProps = {
  record?: RecordDraft;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSubmit: (write: RecordWrite) => void;
};

export function RecordEditor({
  kind,
  defaultCurrency,
  ...props
}: EditorProps & {
  kind: CrmKind;
  defaultCurrency?: string | null;
}) {
  if (kind === "companies") return <CompanyEditor {...props} />;
  if (kind === "contacts") return <ContactEditor {...props} />;
  return <DealEditor {...props} defaultCurrency={defaultCurrency} />;
}

function useOpenedRecord(record: RecordDraft | undefined) {
  return useState(record)[0];
}

const validationLogic = revalidateLogic({ mode: "blur", modeAfterSubmission: "change" });

function recordName(record?: RecordDraft) {
  return record?.name ?? record?.displayName ?? record?.title ?? "";
}

function recordSummary(record?: RecordDraft) {
  return record?.summary ?? record?.notes ?? "";
}

function CompanyEditor({ record: openedRecord, onSubmit, ...dialog }: EditorProps) {
  const { organizationId } = useWorkspaceScope();
  const record = useOpenedRecord(openedRecord);
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: {
      name: recordName(record),
      website: record?.website ?? "",
      domain: record?.domain ?? "",
      summary: recordSummary(record),
    },
    validationLogic,
    validators: { onDynamic: companyFormSchema },
    onSubmit: ({ value }) => {
      const fields = { organizationId, ...toCompanyFields(value) };
      onSubmit(
        record
          ? { action: "updateCompany", entityId: record.entityId, ...fields }
          : { action: "createCompany", requestId, ...fields },
      );
    },
  });
  return (
    <RecordEditorDialog
      kind="companies"
      editing={!!record}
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

function ContactEditor({ record: openedRecord, onSubmit, ...dialog }: EditorProps) {
  const { organizationId } = useWorkspaceScope();
  const record = useOpenedRecord(openedRecord);
  const form = useForm({
    defaultValues: { name: recordName(record), summary: recordSummary(record) },
    validationLogic,
    validators: { onDynamic: contactFormSchema },
    onSubmit: ({ value }) => {
      const fields = { organizationId, ...toContactFields(value) };
      onSubmit(
        record
          ? { action: "updateContact", entityId: record.entityId, ...fields }
          : { action: "createContact", ...fields },
      );
    },
  });
  return (
    <RecordEditorDialog
      kind="contacts"
      editing={!!record}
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

function DealEditor({
  record: openedRecord,
  defaultCurrency,
  error,
  onSubmit,
  ...dialog
}: EditorProps & { defaultCurrency?: string | null }) {
  const { organizationId } = useWorkspaceScope();
  const record = useOpenedRecord(openedRecord);
  const { options: stages } = useActiveStages(organizationId, true);
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: {
      title: recordName(record),
      companyId: record?.companyEntityId ?? "",
      contactId: record?.primaryContactEntityId ?? "",
      stageId: record?.stageId ?? stages.at(0)?.value ?? "",
      amount: record?.amount ?? "",
      currency: (record ? record.currency : defaultCurrency) ?? "",
      closeDate: record?.expectedCloseDate ?? "",
      summary: recordSummary(record),
    },
    validationLogic,
    validators: { onDynamic: dealFormSchema({ creating: !record }) },
    onSubmit: ({ value }) => {
      const fields = {
        organizationId,
        ...toDealFields(value),
        contactEntityIds: [
          ...new Set([
            ...(record?.contactEntityIds ?? []),
            ...(value.contactId ? [value.contactId] : []),
          ]),
        ],
      };
      onSubmit(
        record
          ? {
              action: "updateDeal",
              entityId: record.entityId,
              expectedVersion: record.version ?? 1,
              ...fields,
            }
          : { action: "createDeal", requestId, ...fields },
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
          error={customerError ?? error}
          {...dialog}
          onSubmit={() => void form.handleSubmit()}
        >
          <form.Field name="title">
            {(field) => <RecordNameField kind="deals" field={field} />}
          </form.Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <form.Field name="companyId">
              {(field) => (
                <RecordPicker
                  kinds={["company"]}
                  label="Company"
                  value={field.state.value}
                  onChange={(value) => {
                    field.handleChange(value);
                    // The picker has no blur, so a choice revalidates the customer rule.
                    field.handleBlur();
                  }}
                  initialLabel={record?.companyName}
                />
              )}
            </form.Field>
            <form.Field name="contactId">
              {(field) => (
                <RecordPicker
                  kinds={["contact"]}
                  label="Primary contact"
                  value={field.state.value}
                  onChange={(value) => {
                    field.handleChange(value);
                    field.handleBlur();
                  }}
                  initialLabel={record?.primaryContactName}
                />
              )}
            </form.Field>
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
  size,
  pending,
  error,
  onClose,
  onSubmit,
  children,
}: {
  kind: CrmKind;
  editing: boolean;
  size?: "lg";
  pending: boolean;
  error: Error | string | null;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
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
      size={size}
      saveLabel={editing ? "Save" : `Create ${singular}`}
      pending={pending}
      error={error}
      errorDescription="Couldn’t save this record. Refresh it and try again."
      onClose={onClose}
      onSubmit={onSubmit}
    >
      {children}
    </FormDialog>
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
