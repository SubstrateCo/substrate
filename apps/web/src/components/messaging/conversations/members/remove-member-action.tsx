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
  const removePerson = useRemoveMember(organizationId, conversationId, member.actorId);
  const removeAgentMember = useMutation({
    mutationFn: () =>
      removeAgent({ data: { organizationId, conversationId, actorId: member.actorId } }),
    onSuccess: () => invalidateAddedMembers(client, organizationId, conversationId),
  });
  const agent = member.type === "agent";
  const removal = agent ? removeAgentMember : removePerson;
  const description = publicChannel ? removalCopy.publicChannel : removalCopy.person;
  return (
    <ConfirmDialog
      destructive
      title={`Remove ${member.name}?`}
      description={agent ? removalCopy.agent : description}
      confirmLabel="Remove member"
      pending={removal.isPending}
      error={removal.error}
      errorDescription="This member couldn’t be removed. Try again."
      onConfirm={() => removal.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
      onRestoreFocus={() => {
        document.querySelector<HTMLElement>(membersButtonSelector)?.focus();
      }}
    />
  );
}
