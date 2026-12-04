import { humanMembers } from "@substrate/contracts/messaging/conversations";
import { canManageOwnAgents } from "@substrate/contracts/messaging/permissions";

import { useQuery } from "@tanstack/react-query";

import { AddMembersDialog as AddMembersDialogView } from "@/components/messaging/conversations/members/add-members-dialog-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { AddMembersError } from "@/lib/messaging/add-members";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import { useAddMembers } from "@/queries/messaging/conversations/conversations";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

export function AddMembersDialog({
  organizationId,
  conversation,
  name,
  memberUserIds,
  onClose,
  onRestoreFocus,
}: {
  organizationId: string;
  conversation: Conversation;
  name?: string;
  memberUserIds?: readonly string[];
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const conversationId = conversation.id;
  const { userId } = useWorkspaceScope();
  const canAddPeople = conversation.canManage || memberUserIds !== undefined;
  const canAddAgents = canManageOwnAgents(conversation);
  const catalog = useQuery({ ...agentCatalogQueryOptions(userId), enabled: canAddAgents });
  const memberAgents = new Set(
    conversation.members.flatMap((member) =>
      member.type === "agent" && member.agentId ? [member.agentId] : [],
    ),
  );
  const agents = (canAddAgents ? (catalog.data?.agents ?? []) : []).filter(
    (agent) => agent.enabled && !memberAgents.has(agent.id),
  );
  const members = new Set([
    ...humanMembers(conversation.members).map((member) => member.userId),
    ...(memberUserIds ?? []),
  ]);
  const workspacePeople = useQuery({
    ...workspacePeopleQueryOptions(organizationId),
    enabled: canAddPeople,
  });
  const people = (canAddPeople ? (workspacePeople.data ?? []) : []).filter(
    (person) => !members.has(person.id),
  );
  const add = useAddMembers(organizationId, conversationId);
  return (
    <AddMembersDialogView
      name={name ?? conversationTextLabel(conversation)}
      channel={conversation.kind === "channel"}
      people={people}
      agents={agents}
      allowEmail={canAddPeople}
      pending={add.isPending}
      error={
        add.error ??
        (canAddPeople ? workspacePeople.error : null) ??
        (canAddAgents ? catalog.error : null)
      }
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={(recipients, shareHistory, onPartial) =>
        add.mutate(
          { recipients, shareHistory },
          {
            onSuccess: () => onClose(),
            onError: (error) => {
              if (error instanceof AddMembersError) onPartial(error.completed);
            },
          },
        )
      }
    />
  );
}
