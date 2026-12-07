import {
  crmAccessLabels,
  permissionVerbs,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { ShareAccessSheet } from "./share-access-sheet";
import {
  ownerAssignment,
  personName,
  type RecordPerson,
  type ResponsibleRecord,
} from "@/features/records/crm/crm-management";
import { crmQueries, useCrmAccessWrite, useRecordPeople } from "@/features/records/crm/crm-queries";
import { refreshRecordWrite } from "@/features/records/invalidation";
import { recordRequests } from "@/features/records/requests";
import { SelectField } from "@/features/records/ui/fields";
import { Property } from "@/features/records/ui/rows";
import { FormSheet } from "@/features/records/ui/sheet";
import { ErrorState } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";

function PersonField({
  label,
  people,
  pending,
  error,
  value,
  onChange,
  exclude,
}: {
  label: string;
  people: RecordPerson[];
  pending: boolean;
  error: Error | null;
  value: string | null;
  onChange: (value: string) => void;
  exclude?: string;
}) {
  if (error) return <ErrorState compact error={error} noun="workspace people" />;
  return (
    <SelectField
      label={label}
      value={value}
      onChange={onChange}
      loading={pending}
      searchable
      placeholder={pending ? "Loading people…" : "Choose a person"}
      description={
        pending || people.length ? undefined : "No eligible workspace people are available."
      }
      choices={people
        .filter((person) => person.id !== exclude)
        .map((person) => ({ value: person.id, label: person.name, description: person.email }))}
    />
  );
}

export function RecordOwnerProperty({
  scope,
  record,
  name,
  canReassign,
}: {
  scope: QueryScope;
  record: ResponsibleRecord;
  name: string;
  canReassign: boolean;
}) {
  const directory = useRecordPeople(scope);
  const [open, setOpen] = useState(false);
  let owner = personName(directory.people, record.ownerActorEntityId);
  if (directory.pending) owner = "Loading…";
  if (directory.error) owner = "Unavailable";
  return (
    <>
      <Property
        label="Owner"
        value={owner}
        onPress={canReassign ? () => setOpen(true) : undefined}
      />
      {open ? (
        <OwnerForm scope={scope} record={record} name={name} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}

export function OwnerForm({
  scope,
  record,
  name,
  onClose,
}: {
  scope: QueryScope;
  record: ResponsibleRecord;
  name: string;
  onClose: () => void;
}) {
  const directory = useRecordPeople(scope);
  const write = useCrmAccessWrite(scope);
  const [expected] = useState(record);
  const [personId, setPersonId] = useState<string | null>(null);
  const [keepRestricted, setKeepRestricted] = useState(false);
  return (
    <FormSheet
      title={`Reassign ${name}`}
      description="Choose the person responsible for this record. Responsibility is not security ownership and does not grant access."
      saveLabel="Reassign responsibility"
      dirty={!!personId}
      pending={write.isPending}
      canSave={!!personId && personId !== expected.ownerActorEntityId}
      error={write.error}
      onClose={onClose}
      onSave={() => {
        if (!personId) return;
        write.mutate(
          ownerAssignment(
            scope.organizationId,
            expected,
            personId,
            keepRestricted ? "keep_restricted" : "require_existing_access",
          ),
          { onSuccess: onClose },
        );
      }}
    >
      <PersonField
        label="New owner"
        people={directory.people}
        pending={directory.pending}
        error={directory.error}
        value={personId}
        onChange={setPersonId}
        exclude={expected.ownerActorEntityId}
      />
      <SelectField
        label="If this person cannot read the record"
        value={keepRestricted ? "keep_restricted" : "require_existing_access"}
        onChange={(value) => setKeepRestricted(value === "keep_restricted")}
        choices={[
          { value: "require_existing_access", label: "Do not reassign without existing access" },
          { value: "keep_restricted", label: "Reassign and keep access restricted" },
        ]}
        description={
          keepRestricted
            ? "Warning: this person may be responsible for a record they cannot open. No access will be granted."
            : "Reassignment will fail if this person cannot read the record. An access owner can share it separately first."
        }
      />
    </FormSheet>
  );
}

const crmOutcomes: Record<PermissionLevel, string> = {
  view: "can now view this record",
  comment: "can now comment on this record",
  edit: "can now edit this record",
  owner: "now manages access to this record",
};

/**
 * Who can open a CRM record, as the web "Share" sheet: several people at once, one level each,
 * confirm, and Undo a level change. Responsibility and linked records stay unchanged.
 */
export function RecordSharing({
  scope,
  entityId,
  name,
  onClose,
}: {
  scope: QueryScope;
  entityId: string;
  name: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const directory = useRecordPeople(scope);
  const grants = useQuery(crmQueries.grants(scope, entityId));
  return (
    <ShareAccessSheet
      name={name}
      description="Share this record, not its linked customer records or discussions. Organization roles do not grant access."
      people={directory.people.map((person) => ({
        entityId: person.id,
        name: person.name,
        email: person.email,
      }))}
      members={grants.data ?? []}
      loading={directory.pending || grants.isPending}
      loadError={directory.error ?? grants.error}
      onRetry={() => void grants.refetch()}
      labels={crmAccessLabels}
      ownerNoun="access manager"
      defaultLevel="view"
      effect={(person, level) =>
        level
          ? `${person} will be able to ${permissionVerbs[level]} ${name}. This does not change who is responsible or share linked records.`
          : `${person} will lose their direct access to ${name}. Responsibility and access to linked records stay unchanged.`
      }
      outcome={(level) => crmOutcomes[level]}
      onSave={async (actorEntityId, level) => {
        await recordRequests.mutateCrm(
          level === null
            ? { action: "revoke", organizationId: scope.organizationId, entityId, actorEntityId }
            : {
                action: "share",
                organizationId: scope.organizationId,
                entityId,
                actorEntityId,
                level,
              },
        );
      }}
      onSettled={() => void refreshRecordWrite(client, scope, { family: "crm", action: "share" })}
      onClose={onClose}
    />
  );
}
