import { humanMembers } from "@substrate/contracts/messaging/conversations";
import { addMembersFormSchema } from "@substrate/contracts/messaging/forms";
import { canManageOwnAgents } from "@substrate/contracts/messaging/permissions";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { HeaderMember } from "../header/conversation-header";
import { RecipientField } from "./recipient-field";
import { removeAgent } from "@/api/messaging/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useUnfinishedRecipient } from "@/components/people/use-unfinished-recipient";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { AddMembersError } from "@/lib/messaging/add-members";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { recipientKey, recipientSummary } from "@/lib/people/people-picker";
import { useOwnAgentTargets } from "@/queries/agents/own-agent-targets";
import {
  useAddMembers,
  useConversationMembers,
} from "@/queries/messaging/conversations/conversations";
import { useRemoveMember } from "@/queries/messaging/messages/mutations";
import { invalidateAddedMembers } from "@/queries/messaging/mutations";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

function addMembersError(error: Error | null) {
  if (!(error instanceof AddMembersError)) return "We couldn’t load people to add. Try again.";
  const reason = actionErrorMessage(
    error.cause instanceof Error ? error.cause : new Error(),
    "We couldn’t add everyone. Review the remaining people and try again.",
  );
  return error.completed.length ? `${error.completed.length} added. ${reason}` : reason;
}

function useAvailableMembers(organizationId: string, userId: string, conversation: Conversation) {
  const canAddPeople = conversation.canManage;
  const canAddAgents = canManageOwnAgents(conversation);
  const own = useOwnAgentTargets(userId, organizationId, canAddAgents);
  const current = useConversationMembers(organizationId, conversation) ?? conversation.members;
  const workspacePeople = useQuery({
    ...workspacePeopleQueryOptions(organizationId),
    enabled: canAddPeople,
  });
  const memberAgents = new Set(
    conversation.members.flatMap((m) => (m.type === "agent" && m.agentId ? [m.agentId] : [])),
  );
  const members = new Set(humanMembers(current).map((m) => m.userId));
  return {
    agents: canAddAgents ? own.targets.filter((agent) => !memberAgents.has(agent.id)) : [],
    people: canAddPeople ? (workspacePeople.data ?? []).filter((p) => !members.has(p.id)) : [],
    error: (canAddPeople ? workspacePeople.error : null) ?? (canAddAgents ? own.error : null),
  };
}

export function AddMembersDialog({
  conversation,
  onClose,
  onRestoreFocus,
}: {
  conversation: Conversation;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const canAddPeople = conversation.canManage;
  const available = useAvailableMembers(organizationId, userId, conversation);
  const add = useAddMembers(organizationId, conversation.id);
  const error = add.error ?? available.error;
  const name = conversationTextLabel(conversation);
  const channel = conversation.kind === "channel";
  const unfinishedRecipient = useUnfinishedRecipient("add-member-people");
  const noRecipients: PickedRecipient[] = [];
  const form = useForm({
    defaultValues: { recipients: noRecipients },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: addMembersFormSchema },
    onSubmit: ({ value }) =>
      add.mutate(value, {
        onSuccess: onClose,
        onError: (err) => {
          if (!(err instanceof AddMembersError)) return;
          const completed = new Set(err.completed.map(recipientKey));
          form.setFieldValue("recipients", (selected) =>
            selected.filter((entry) => !completed.has(recipientKey(entry))),
          );
        },
      }),
    onSubmitInvalid: () => document.getElementById(unfinishedRecipient.id)?.focus(),
  });
  const recipients = useSelector(form.store, (state) => state.values.recipients);
  const partnerEmails = canAddPeople && channel && conversation.partner;
  let description = "Workspace members and your agents join right away.";
  if (!canAddPeople)
    description = "Add your agents here. They read with your access and run on your desktop.";
  else if (partnerEmails)
    description =
      "Add workspace members and your agents. To add someone from a partner organization this channel is shared with, type their email.";
  else if (channel)
    description =
      "Add workspace members and your agents. To work with a partner, share this channel with their organization from the channel menu.";
  const target = canAddPeople ? "people and agents" : "agents";
  let saveLabel = canAddPeople ? "Add people" : "Add agents";
  if (recipients.length) saveLabel = `Add ${recipientSummary(recipients)}`;

  return (
    <FormDialog
      title={name ? `Add ${target} to ${name}` : `Add ${target}`}
      description={description}
      saveLabel={saveLabel}
      pending={add.isPending}
      disabled={!recipients.length && !unfinishedRecipient.pendingText.trim()}
      status={recipients.length ? `${recipients.length} chosen` : null}
      error={error}
      errorDescription={addMembersError(error)}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => {
        if (unfinishedRecipient.refuse()) return;
        return form.handleSubmit();
      }}
    >
      <form.Field name="recipients">
        {(field) => (
          <RecipientField
            field={field}
            unfinished={unfinishedRecipient}
            unfinishedMessage={
              canAddPeople ? undefined : "Choose an agent from the list, or clear your search."
            }
            agentsOnly={!canAddPeople}
            people={available.people}
            agents={available.agents}
            allowEmail={partnerEmails}
            disabled={add.isPending}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}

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
        document.querySelector<HTMLElement>("[data-conversation-members]")?.focus();
      }}
    />
  );
}
