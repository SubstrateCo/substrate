import { recordOwnerFormSchema, type RecordOwnerFormValues } from "@substrate/contracts/crm/forms";
import type { CrmWrite } from "@substrate/contracts/crm/input";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useId, useState } from "react";

import { RecordPersonField } from "./record-people";
import { useRecordPeople } from "./record-people-directory";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCrmMutation } from "@/queries/crm/mutations";

type Assignment = Extract<CrmWrite, { action: "assignOwner" }>;

export type RecordOwnerProps = {
  entityId: string;
  name: string;
  record: { kind: "deal"; ownerActorEntityId: string; version: number };
  onClose: () => void;
  onRestoreFocus?: () => void;
};

export function RecordOwner({ entityId, name, record, onClose, onRestoreFocus }: RecordOwnerProps) {
  const { organizationId } = useWorkspaceScope();
  const id = useId();
  const mutation = useCrmMutation(organizationId);
  const directory = useRecordPeople();
  const [expectedRecord] = useState(record);
  const canAssign = (personId: string) =>
    directory.people.some((person) => person.id === personId) &&
    personId !== expectedRecord.ownerActorEntityId;
  const defaultValues: RecordOwnerFormValues = {
    personId: "",
    decision: "require_existing_access",
  };
  const form = useForm({
    defaultValues,
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: recordOwnerFormSchema },
    listeners: { onChange: () => mutation.reset() },
    onSubmit: ({ value }) => {
      if (!canAssign(value.personId)) return;
      const input: Assignment = {
        action: "assignOwner",
        organizationId,
        entityId,
        ownerActorEntityId: value.personId,
        expectedOwnerActorEntityId: expectedRecord.ownerActorEntityId,
        accessDecision: value.decision,
        expectedVersion: expectedRecord.version,
      };
      mutation.mutate(input, { onSuccess: onClose });
    },
  });
  return (
    <form.Subscribe selector={(state) => state.values}>
      {({ personId, decision }) => (
        <FormDialog
          title={`Reassign ${name}`}
          description="Choose the person responsible for this record. Responsibility is not security ownership and does not grant access."
          saveLabel="Reassign responsibility"
          pending={mutation.isPending}
          disabled={!canAssign(personId)}
          error={mutation.error}
          errorDescription="Couldn’t reassign responsibility. The record may have changed, or this person may not have access. Reload and try again, share the record separately, or explicitly keep access restricted."
          onClose={onClose}
          onRestoreFocus={onRestoreFocus}
          onSubmit={() => void form.handleSubmit()}
        >
          <form.Field name="personId">
            {(field) => (
              <RecordPersonField
                directory={directory}
                value={field.state.value}
                onValueChange={field.handleChange}
                disabled={mutation.isPending}
              />
            )}
          </form.Field>
          <form.Field name="decision">
            {(field) => (
              <Field>
                <FieldLabel id={`${id}-access`}>If this person cannot read the record</FieldLabel>
                <RadioGroup
                  aria-labelledby={`${id}-access`}
                  value={field.state.value}
                  onValueChange={(value) => {
                    if (value === "require_existing_access" || value === "keep_restricted")
                      field.handleChange(value);
                  }}
                >
                  <Field orientation="horizontal">
                    <RadioGroupItem id={`${id}-require`} value="require_existing_access" />
                    <FieldLabel htmlFor={`${id}-require`}>
                      Do not reassign without existing access
                    </FieldLabel>
                  </Field>
                  <Field orientation="horizontal">
                    <RadioGroupItem id={`${id}-restricted`} value="keep_restricted" />
                    <FieldLabel htmlFor={`${id}-restricted`}>
                      Reassign and keep access restricted
                    </FieldLabel>
                  </Field>
                </RadioGroup>
                <FieldDescription>
                  {decision === "keep_restricted"
                    ? "Warning: this person may be responsible for a record they cannot open. No access will be granted."
                    : "Reassignment will fail if this person cannot read the record. An access owner can share it separately first."}
                </FieldDescription>
              </Field>
            )}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
