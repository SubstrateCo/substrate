import { permissionVerbs } from "@substrate/contracts/access/levels";

import { useQuery } from "@tanstack/react-query";

import { previewProjectRevocation } from "@/api/tasks/requests";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import type { AccessPerson } from "@/components/people/access-list";
import { queryKeys } from "@/queries/keys";

export function ProjectRevocation({
  organizationId,
  projectEntityId,
  project,
  person,
  pending,
  error,
  onClose,
  onConfirm,
}: {
  organizationId: string;
  projectEntityId: string;
  project: string;
  person: AccessPerson;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onConfirm: (options: { expectedAccessVersion: number; unassignTasks?: true }) => void;
}) {
  const actorEntityId = person.entityId;
  const preview = useQuery({
    queryKey: queryKeys.projectRevocation(organizationId, projectEntityId, actorEntityId),
    queryFn: ({ signal }) =>
      previewProjectRevocation({
        data: { organizationId, projectEntityId, actorEntityId },
        signal,
      }),
    // Freeze the reviewed impact until the owner closes this dialog.
    staleTime: "static",
    gcTime: 0,
    retry: false,
  });
  const plan = preview.data;
  const failure = error ?? preview.error;
  if (!plan || plan.archivedTasks || failure)
    return (
      <ConfirmDialog
        title={plan?.archivedTasks ? "Restore archived tasks first" : "Remove direct access?"}
        description={
          plan?.archivedTasks
            ? `${person.name} or their agents have ${plan.archivedTasks} archived ${plan.archivedTasks === 1 ? "task" : "tasks"} in ${project}. Restore those tasks before removing access.`
            : `Review access and assignments for ${person.name} in ${project}.`
        }
        error={failure}
        errorDescription="Close this dialog and review access again."
        onClose={onClose}
      />
    );
  const unassign = plan.assignedTasks > 0 && plan.remainingLevel === null;
  const removeLabel = plan.remainingLevel ? "Remove direct access" : "Remove access";
  return (
    <ConfirmDialog
      title="Remove direct access?"
      description={
        plan.remainingLevel
          ? `${person.name} will lose direct access to ${project}. They and their agents can still ${permissionVerbs[plan.remainingLevel]} this project through the workspace.${plan.remainingLevel === "edit" ? " This includes deleting tasks." : ""} Assignments will stay in place.`
          : `${person.name} and their agents will lose access to ${project}, including all tasks, subtasks and comments. Linked messages keep their own access.`
      }
      destructive
      pending={pending}
      confirmLabel={unassign ? "Remove access and unassign tasks" : removeLabel}
      onConfirm={() =>
        onConfirm({
          expectedAccessVersion: plan.accessVersion,
          ...(unassign && { unassignTasks: true as const }),
        })
      }
      onClose={onClose}
    >
      {unassign && (
        <p className="text-sm">
          This will unassign {plan.assignedTasks} {plan.assignedTasks === 1 ? "task" : "tasks"}{" "}
          assigned to {person.name} or their agents. Restoring access won’t restore these
          assignments.
        </p>
      )}
    </ConfirmDialog>
  );
}
