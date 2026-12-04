import {
  atLeast,
  permissionLabels,
  permissionLevels,
  permissionVerbs,
  type PermissionLevel,
} from "@substrate/contracts/access/levels";
import { isLastOwner } from "@substrate/contracts/tasks/project-access";

import { useRef, type ReactNode } from "react";

import type { ProjectDetail } from "../../types";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { GroupTitle, SettingsCard } from "@/components/layout/settings-section";
import { AccessRow } from "@/components/people/access-row";
import { ShareAccessDialog } from "@/components/records/management/share-access-dialog";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity, actorKindLabel } from "@/lib/actors/identity";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { UserPlus } from "lucide-react";
import { toast } from "sonner";

const outcomes: Record<PermissionLevel, string> = {
  view: "can now view this project",
  comment: "can now comment on this project",
  edit: "can now edit this project",
  owner: "is now an owner",
};

const projectPermissionOptions = permissionLevels.map((value) => ({
  value,
  label: permissionLabels[value],
}));

type AccessChange = {
  actorEntityId: string;
  name: string;
  level: PermissionLevel;
  previous?: PermissionLevel;
};

type ErrorSurface = { kind: "dialog"; onSuccess: () => void } | { kind: "toast" };

type SharingDialog =
  | { kind: "add" }
  | { kind: "raise"; actorEntityId: string; name: string; level: PermissionLevel }
  | { kind: "remove"; actorEntityId: string; name: string };

export function ProjectSharing({ projectEntityId }: { projectEntityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const { resource, capabilities } = useLoadedProject(organizationId, projectEntityId);
  const share = useTasksMutation(organizationId);
  const addButton = useRef<HTMLButtonElement>(null);
  const { value: dialog, open, close, restoreFocus } = useStateDialog<SharingDialog>(addButton);
  const scope = { organizationId, projectEntityId };
  const apply = (change: AccessChange, surface: ErrorSurface) =>
    share.mutate(
      { action: "share", ...scope, actorEntityId: change.actorEntityId, level: change.level },
      {
        onError: (error) => {
          if (surface.kind === "toast")
            toast.error(actionErrorMessage(error, "Couldn’t change access. Try again."));
        },
        onSuccess: () => {
          const { previous } = change;
          toast.success(`${change.name} ${outcomes[change.level]}.`, {
            action: previous && {
              label: "Undo",
              onClick: () =>
                apply({ ...change, level: previous, previous: undefined }, { kind: "toast" }),
            },
          });
          if (surface.kind === "dialog") surface.onSuccess();
        },
      },
    );
  const detail = resource.data;
  if (!detail) return null;
  const pending = share.isPending;
  if (!capabilities.canManageAccess)
    return (
      <ProjectAccessCard>
        {detail.members.map((member) => (
          <ProjectMemberRow
            key={`${member.actorEntityId}:${member.level}`}
            member={member}
            editable={false}
            pending={pending}
          />
        ))}
      </ProjectAccessCard>
    );
  const openDialog = (next: SharingDialog) => {
    share.reset();
    open(next);
  };
  const project = detail.project.name;
  const confirm = {
    pending,
    error: share.error,
    errorDescription: "Couldn’t change access. Try again.",
    onClose: close,
    onRestoreFocus: restoreFocus,
  };
  return (
    <>
      <ProjectAccessCard
        actions={
          <Button
            ref={addButton}
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => openDialog({ kind: "add" })}
          >
            <UserPlus aria-hidden="true" />
            Share
          </Button>
        }
      >
        {detail.members.map((member) => {
          const lastOwner = isLastOwner(detail.members, member.actorEntityId);
          if (lastOwner)
            return (
              <ProjectMemberRow
                key={`${member.actorEntityId}:${member.level}`}
                member={member}
                editable={false}
                note="Only owner. Add another owner to change this."
                pending={pending}
              />
            );
          const { actorEntityId, name } = member;
          return (
            <ProjectMemberRow
              key={`${member.actorEntityId}:${member.level}`}
              member={member}
              editable
              pending={pending}
              onChange={(level) => {
                if (!atLeast(member.level, level))
                  openDialog({ kind: "raise", actorEntityId, name, level });
                else
                  apply({ actorEntityId, name, level, previous: member.level }, { kind: "toast" });
              }}
              onRemove={() => openDialog({ kind: "remove", actorEntityId, name })}
            />
          );
        })}
      </ProjectAccessCard>
      {dialog?.kind === "raise" && (
        <ConfirmDialog
          {...confirm}
          title={`Give ${dialog.name} more access?`}
          description={`${dialog.name} will be able to ${permissionVerbs[dialog.level]} ${project}.`}
          confirmLabel="Change access"
          onConfirm={() => {
            if (pending) return;
            apply(
              { actorEntityId: dialog.actorEntityId, name: dialog.name, level: dialog.level },
              { kind: "dialog", onSuccess: close },
            );
          }}
        >
          <p className="text-sm">
            This applies to every task, subtask, and comment in this project.
          </p>
        </ConfirmDialog>
      )}
      {dialog?.kind === "remove" && (
        <ConfirmDialog
          {...confirm}
          title={`Remove ${dialog.name}’s direct access?`}
          description={`Remove ${dialog.name}’s access to ${project}? Their agents also lose access.`}
          confirmLabel="Remove access"
          destructive
          onConfirm={() => {
            if (pending) return;
            share.mutate(
              { action: "revoke", ...scope, actorEntityId: dialog.actorEntityId },
              {
                onSuccess: () => {
                  toast.success(`${dialog.name} no longer has access.`);
                  close();
                },
              },
            );
          }}
        >
          <p className="text-sm">
            This removes the direct grant for the project and its tasks, subtasks, and comments.
            Organization roles do not preserve access. Linked messages keep their own permissions.
          </p>
        </ConfirmDialog>
      )}
      {dialog?.kind === "add" && (
        <ShareAccessDialog
          name={project}
          idPrefix="project-sharing"
          description="Share every task, subtask, and comment in this project. Linked messages keep their own access."
          people={detail.actors.flatMap((actor) =>
            actor.type === "human" && actor.email
              ? [
                  {
                    entityId: actor.entityId,
                    name: actor.name,
                    image: actor.image,
                    email: actor.email,
                  },
                ]
              : [],
          )}
          members={detail.members}
          pending={pending}
          effect={(person, level) =>
            level
              ? `${person} will be able to ${permissionVerbs[level]} ${project} and all its tasks, subtasks, and comments. Their agents get the same access.`
              : `${person} will lose direct access to ${project} and all its tasks, subtasks, and comments. Linked messages keep their own access.`
          }
          onSave={async (actorEntityId, level) => {
            if (level === null)
              await share.mutateAsync({ action: "revoke", ...scope, actorEntityId });
            else await share.mutateAsync({ action: "share", ...scope, actorEntityId, level });
          }}
          onClose={() => {
            share.reset();
            close();
          }}
          onRestoreFocus={restoreFocus}
        />
      )}
    </>
  );
}

function ProjectAccessCard({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <SettingsCard label="Project access">
      <GroupTitle
        title="Project access"
        description="These people have access, as do their agents. Organization roles do not grant access to this project."
        actions={actions}
      />
      <ul className="-mx-2.5 divide-y">{children}</ul>
    </SettingsCard>
  );
}

function ProjectMemberRow(
  props: {
    member: ProjectDetail["members"][number];
    pending: boolean;
  } & (
    | { editable: true; onChange: (level: PermissionLevel) => void; onRemove: () => void }
    | {
        editable: false;
        note?: string;
      }
  ),
) {
  const { member, pending } = props;
  const actor = actorIdentity(member);
  return (
    <AccessRow
      actor={actor}
      meta={
        <>
          {actorKindLabel(actor)}
          {!props.editable && props.note && ` · ${props.note}`}
        </>
      }
      level={permissionLabels[member.level]}
      levelControl={
        props.editable ? (
          <OptionSelect
            value={member.level}
            disabled={pending}
            options={projectPermissionOptions}
            onChange={(next) => {
              if (next !== member.level) props.onChange(next);
            }}
            trigger={{
              size: "sm",
              variant: "ghost",
              "aria-label": `${member.name} permission`,
              className: "w-30",
            }}
            content={{ position: "popper", align: "end" }}
          />
        ) : undefined
      }
      disabled={pending}
      onRemove={props.editable ? props.onRemove : undefined}
    />
  );
}
