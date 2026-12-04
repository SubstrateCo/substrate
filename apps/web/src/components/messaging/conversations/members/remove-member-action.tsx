import { useMutation, useQueryClient } from "@tanstack/react-query";

import { membersButtonSelector, type HeaderMember } from "../header/conversation-header";
import { removeAgent } from "@/api/messaging/requests";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useRemoveMember } from "@/queries/messaging/messages/mutations";
import { invalidateAddedMembers } from "@/queries/messaging/mutations";

const removalCopy = {
  person:
    "They and their agents will lose access through this organization. Access through another connected organization is unchanged. Their past messages and linked work will remain.",
  publicChannel:
    "This ends their membership. This channel is public: they can still read its history, post, and rejoin.",
  agent:
    "This agent stops reading and replying here. Its earlier messages stay, and you can add it back later.",
};

export function RemoveMemberDialog({
  conversationId,
  member,
  publicChannel,
  onClose,
}: {
  conversationId: string;
  member: HeaderMember;
  publicChannel: boolean;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const remove = useRemoveMember(organizationId, conversationId, member.actorId);
  const removeAgentMember = useMutation({
    mutationFn: (actorId: string) =>
      removeAgent({ data: { organizationId, conversationId, actorId } }),
    onSuccess: () => invalidateAddedMembers(client, organizationId, conversationId),
  });
  const removal =
    member.type === "agent"
      ? {
          mutation: removeAgentMember,
          description: removalCopy.agent,
          confirm: () => removeAgentMember.mutate(member.actorId, { onSuccess: onClose }),
        }
      : {
          mutation: remove,
          description: publicChannel ? removalCopy.publicChannel : removalCopy.person,
          confirm: () => remove.mutate(undefined, { onSuccess: onClose }),
        };
  return (
    <ConfirmDialog
      destructive
      title={`Remove ${member.name}?`}
      description={removal.description}
      confirmLabel="Remove member"
      pending={removal.mutation.isPending}
      error={removal.mutation.error}
      errorDescription="This member couldn’t be removed. Try again."
      onConfirm={removal.confirm}
      onClose={onClose}
      onRestoreFocus={() => {
        document.querySelector<HTMLElement>(membersButtonSelector)?.focus();
      }}
    />
  );
}
