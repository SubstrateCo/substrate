import { crmAccessLabels, permissionVerbs } from "@substrate/contracts/access/levels";

import { useQuery } from "@tanstack/react-query";

import { useRecordPeople } from "./record-people-directory";
import { ShareAccessDialog } from "@/components/records/management/share-access-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { crmGrantsOptions } from "@/queries/crm/management";
import { useCrmMutation } from "@/queries/crm/mutations";

export function RecordSharing({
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
    <ShareAccessDialog
      name={name}
      idPrefix={`share-${noun}`}
      description="Share this record, not its linked customer records or discussions. Organization roles do not grant access."
      people={directory.people.map((person) => ({ ...person, entityId: person.id }))}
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
