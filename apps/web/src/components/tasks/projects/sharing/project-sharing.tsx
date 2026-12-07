import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { ProjectDiscussionAgents } from "../editor/project-discussion-agents";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import type { AccessPerson } from "@/components/people/access-list";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { discussionAgentsQueryOptions } from "@/queries/messaging/discussion-agents";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { UserPlus, Users } from "lucide-react";
import { toast } from "sonner";

const outcomes: Record<PermissionLevel, string> = {
  view: "can now view this project",
  comment: "can now comment on this project",
  edit: "can now edit this project",
  owner: "is now an owner",
};

/** The header button that opens who can access a project and which agents join its tasks. */
export function ProjectSharing({
  projectEntityId,
  compact = false,
}: {
  projectEntityId: string;
  compact?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const { resource, capabilities } = useLoadedProject(organizationId, projectEntityId);
  const share = useTasksMutation(organizationId);
  const button = useRef<HTMLButtonElement>(null);
  const focus = useFocusReturn(button);
  const [open, setOpen] = useState(false);
  // The same query as the Agents tab, so the tab label can count them.
  const agents = useQuery({
    ...discussionAgentsQueryOptions(organizationId, projectEntityId),
    enabled: open,
  });
  const detail = resource.data;
  if (!detail) return null;
  const canManage = capabilities.canManageAccess;
  const project = detail.project.name;
  const scope = { organizationId, projectEntityId };
  const label = canManage ? "Share" : "View access";
  const Icon = canManage ? UserPlus : Users;
  const people: AccessPerson[] = detail.actors.flatMap((actor) =>
    actor.type === "human" && actor.email
      ? [{ entityId: actor.entityId, name: actor.name, image: actor.image, email: actor.email }]
      : [],
  );
  // A member outside the organization's people still shows by name, without an email.
  for (const member of detail.members)
    if (!people.some((person) => person.entityId === member.actorEntityId))
      people.push({
        entityId: member.actorEntityId,
        name: member.name,
        image: member.image,
        email: "",
      });
  const level = (actorEntityId: string, next: PermissionLevel, name: string) =>
    share.mutate(
      { action: "share", ...scope, actorEntityId, level: next },
      {
        onSuccess: () => toast.success(`${name} ${outcomes[next]}.`),
        onError: (error) =>
          toast.error(actionErrorMessage(error, "Couldn’t change access. Try again.")),
      },
    );
  const launch = () => {
    share.reset();
    focus.remember();
    setOpen(true);
  };
  return (
    <>
      {compact ? (
        <IconAction label={label} ref={button} onClick={launch}>
          <Icon aria-hidden="true" />
        </IconAction>
      ) : (
        <Button ref={button} variant="outline" size="sm" onClick={launch}>
          <Icon aria-hidden="true" />
          {label}
        </Button>
      )}
      {open && (
        <ShareAccessSheet
          name={project}
          canManage={canManage}
          idPrefix="project-sharing"
          description="Share every task, subtask, and comment in this project. Linked messages keep their own access."
          accessNote="Direct access · These people’s agents use the same access. Organization roles do not grant access to this project."
          effect={(person, next) =>
            next
              ? `${person} will be able to ${permissionVerbs[next]} ${project} and all its tasks, subtasks, and comments. Their agents get the same access.`
              : `${person} will lose direct access to ${project} and all its tasks, subtasks, and comments. Their agents also lose access. Linked messages keep their own access.`
          }
          people={people}
          members={detail.members}
          pending={share.isPending}
          onSave={async (actorEntityId, next) => {
            const member = detail.members.find((item) => item.actorEntityId === actorEntityId);
            if (next === null) {
              await share.mutateAsync({ action: "revoke", ...scope, actorEntityId });
              return;
            }
            await share.mutateAsync({ action: "share", ...scope, actorEntityId, level: next });
            const previous = member?.level;
            if (!member || !previous || previous === next) return;
            toast.success(`${member.name} ${outcomes[next]}.`, {
              action: { label: "Undo", onClick: () => level(actorEntityId, previous, member.name) },
            });
          }}
          onClose={() => {
            share.reset();
            setOpen(false);
          }}
          onRestoreFocus={focus.restore}
          tabs={[
            {
              value: "agents",
              label: (
                <>
                  Agents{" "}
                  {agents.data && (
                    <span className="text-muted-foreground tabular-nums">{agents.data.length}</span>
                  )}
                </>
              ),
              content: <ProjectDiscussionAgents projectEntityId={projectEntityId} />,
            },
          ]}
        />
      )}
    </>
  );
}
