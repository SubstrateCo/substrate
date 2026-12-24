import type { PermissionLevel } from "@substrate/contracts/access/levels";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { ProjectDiscussionAgents } from "../editor/project-discussion-agents";
import { projectAccessCopy } from "./project-access-copy";
import { ProjectRevocation } from "./project-revocation";
import { ResponsiveAction } from "@/components/feedback/actions/responsive-action";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import type { AccessPerson } from "@/components/people/access-list";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { discussionAgentsQueryOptions } from "@/queries/messaging/discussion-agents";
import { useTasksMutation } from "@/queries/tasks/mutations";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { UserPlus, Users } from "lucide-react";
import { toast } from "sonner";

const outcomes: Record<PermissionLevel, string> = {
  view: "has direct permission to view this project",
  comment: "has direct permission to comment on this project",
  edit: "has direct permission to edit this project",
  owner: "is now an owner",
};

/** The header button that opens who can access a project and which agents join its tasks. */
export function ProjectSharing({ projectEntityId }: { projectEntityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const { resource, capabilities } = useLoadedProject(organizationId, projectEntityId);
  const share = useTasksMutation(organizationId);
  const undo = useTasksMutation(organizationId, {
    errorMessage: "Couldn’t change access. Try again.",
  });
  const button = useRef<HTMLButtonElement>(null);
  const focus = useFocusReturn(button);
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<AccessPerson | null>(null);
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
  for (const member of detail.members)
    if (!people.some((person) => person.entityId === member.actorEntityId))
      people.push({
        entityId: member.actorEntityId,
        name: member.name,
        image: member.image,
        email: "",
      });
  const level = (actorEntityId: string, next: PermissionLevel, name: string) =>
    undo.mutate(
      { action: "share", ...scope, actorEntityId, level: next },
      { onSuccess: () => toast.success(`${name} ${outcomes[next]}.`) },
    );
  const launch = () => {
    share.reset();
    focus.remember();
    setOpen(true);
  };
  return (
    <>
      <ResponsiveAction
        ref={button}
        label={label}
        icon={<Icon aria-hidden="true" />}
        onClick={launch}
      />
      {open && (
        <ShareAccessSheet
          name={project}
          canManage={canManage}
          idPrefix="project-sharing"
          {...projectAccessCopy(detail.project)}
          people={people}
          members={detail.members}
          pending={share.isPending || undo.isPending}
          onReviewRemoval={(person) => {
            share.reset();
            setRemoving(person);
          }}
          onSave={async (actorEntityId, next) => {
            const member = detail.members.find((item) => item.actorEntityId === actorEntityId);
            if (next === null) return;
            await share.mutateAsync({ action: "share", ...scope, actorEntityId, level: next });
            const previous = member?.level;
            if (!member || !previous || previous === next) return;
            toast.success(`${member.name} ${outcomes[next]}.`, {
              action: { label: "Undo", onClick: () => level(actorEntityId, previous, member.name) },
            });
          }}
          onClose={() => {
            share.reset();
            setRemoving(null);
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
      {open && canManage && removing && (
        <ProjectRevocation
          {...scope}
          project={project}
          person={removing}
          pending={share.isPending}
          error={share.error}
          onClose={() => setRemoving(null)}
          onConfirm={(options) =>
            share.mutate(
              { action: "revoke", ...scope, actorEntityId: removing.entityId, ...options },
              {
                onSuccess: () => {
                  setRemoving(null);
                  toast.success("Direct access removed.");
                },
              },
            )
          }
        />
      )}
    </>
  );
}
