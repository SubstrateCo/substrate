import { crmAccessLabels, permissionVerbs } from "@substrate/contracts/access/levels";
import { recordOwnerFormSchema, type RecordOwnerFormValues } from "@substrate/contracts/crm/forms";
import { recordTypes } from "@substrate/contracts/records";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { Property } from "@/components/layout/record-section";
import { ActorSelectField } from "@/components/people/actor-select-field";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { ActorProperty } from "@/components/records/properties/actor-property";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordPeople } from "@/lib/people/record-people";
import { crmGrantsOptions, crmPeopleOptions } from "@/queries/crm/management";
import { useCrmMutation } from "@/queries/crm/mutations";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

export type ResponsibleRecord = { kind: "deal"; ownerActorEntityId: string; version: number };

function useRecordPeople() {
  const { organizationId } = useWorkspaceScope();
  const actors = useQuery(crmPeopleOptions(organizationId));
  const members = useQuery(workspacePeopleQueryOptions(organizationId));
  const error = actors.error ?? members.error;
  return {
    people: error ? [] : recordPeople(actors.data ?? [], members.data ?? []),
    pending: actors.isPending || members.isPending,
    error,
    retry: () => {
      void actors.refetch();
      void members.refetch();
    },
  };
}

export function RecordResponsible({ actorEntityId }: { actorEntityId: string }) {
  const directory = useRecordPeople();
  const label = recordTypes.deal.responsible.label;
  if (directory.error) return <Property label={label}>Unavailable</Property>;
  if (directory.pending)
    return (
      <Property label={label}>
        <span role="status" aria-label="Loading">
          <SkeletonText width="6rem" />
        </span>
      </Property>
    );
  return <ActorProperty kind="deal" value={actorEntityId} actors={directory.people} />;
}

export function RecordSharingDialog({
  entityId,
  name,
  noun,
  onClose,
  onRestoreFocus,
}: {
  entityId: string;
  name: string;
  noun: string;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useCrmMutation(organizationId);
  const directory = useRecordPeople();
  const grants = useQuery(crmGrantsOptions(organizationId, entityId));
  return (
    <ShareAccessSheet
      name={name}
      idPrefix={`share-${noun}`}
      description="Share this record, not its linked customer records or discussions. Organization roles do not grant access."
      people={directory.people}
      members={grants.data ?? []}
      loading={directory.pending || grants.isPending}
      loadError={directory.error ?? grants.error}
      onRetry={() => {
        void grants.refetch();
        directory.retry();
      }}
      labels={crmAccessLabels}
      ownerNoun="access manager"
      pending={mutation.isPending}
      effect={(person, level) =>
        level
          ? `${person} will be able to ${permissionVerbs[level]} ${name}. This does not change who is responsible or share linked records.`
          : `${person} will lose their direct access to ${name}. Responsibility and access to linked records stay unchanged.`
      }
      onSave={async (actorEntityId, level) => {
        await mutation.mutateAsync(
          level === null
            ? { action: "revoke", organizationId, entityId, actorEntityId }
            : { action: "share", organizationId, entityId, actorEntityId, level },
        );
      }}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    />
  );
}

export function RecordOwnerDialog({
  entityId,
  name,
  record,
  onClose,
  onRestoreFocus,
}: {
  entityId: string;
  name: string;
  record: ResponsibleRecord;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const id = useId();
  const mutation = useCrmMutation(organizationId);
  const directory = useRecordPeople();
  const [expected] = useState(record);
  const canAssign = (personId: string) =>
    directory.people.some((person) => person.id === personId) &&
    personId !== expected.ownerActorEntityId;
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
      mutation.mutate(
        {
          action: "assignOwner",
          organizationId,
          entityId,
          ownerActorEntityId: value.personId,
          expectedOwnerActorEntityId: expected.ownerActorEntityId,
          accessDecision: value.decision,
          expectedVersion: expected.version,
        },
        { onSuccess: onClose },
      );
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
              <ActorSelectField
                label="Person"
                placeholder="Choose a person"
                actors={directory.people}
                value={field.state.value || null}
                onChange={(next) => field.handleChange(next ?? "")}
                disabled={mutation.isPending || directory.pending || Boolean(directory.error)}
                searchLabel="Search people"
                unassigned={false}
              >
                {directory.pending && (
                  <span role="status" aria-label="Loading workspace people">
                    <SkeletonText width="12rem" />
                  </span>
                )}
                <FormMessage
                  error={directory.error}
                  errorDescription="Couldn’t load workspace people. Close this dialog and try again."
                />
              </ActorSelectField>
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
