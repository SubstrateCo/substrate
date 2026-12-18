import { humanMembers } from "@substrate/contracts/messaging/conversations";
import { addMembersFormSchema } from "@substrate/contracts/messaging/forms";
import { canManageOwnAgents } from "@substrate/contracts/messaging/permissions";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { RecipientField } from "./recipient-field";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useUnfinishedRecipient } from "@/components/people/use-unfinished-recipient";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { AddMembersError } from "@/lib/messaging/add-members";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { recipientKey, recipientSummary } from "@/lib/people/people-picker";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import {
  useAddMembers,
  useConversationMembers,
} from "@/queries/messaging/conversations/conversations";
import { workspacePeopleQueryOptions } from "@/queries/organizations/people";

export function AddMembersDialog({
  conversation,
  onClose,
  onRestoreFocus,
}: {
  conversation: Conversation;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const canAddPeople = conversation.canManage;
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
  const current = useConversationMembers(organizationId, conversation) ?? conversation.members;
  const members = new Set(humanMembers(current).map((member) => member.userId));
  const workspacePeople = useQuery({
    ...workspacePeopleQueryOptions(organizationId),
    enabled: canAddPeople,
  });
  const people = (canAddPeople ? (workspacePeople.data ?? []) : []).filter(
    (person) => !members.has(person.id),
  );
  const add = useAddMembers(organizationId, conversation.id);
  const error =
    add.error ??
    (canAddPeople ? workspacePeople.error : null) ??
    (canAddAgents ? catalog.error : null);
  const name = conversationTextLabel(conversation);
  const channel = conversation.kind === "channel";
  const pending = add.isPending;
  const unfinishedRecipient = useUnfinishedRecipient("add-member-people");
  const noRecipients: PickedRecipient[] = [];
  const form = useForm({
    defaultValues: { recipients: noRecipients },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: addMembersFormSchema },
    onSubmit: ({ value }) => {
      add.mutate(value, {
        onSuccess: () => onClose(),
        onError: (error) => {
          if (!(error instanceof AddMembersError)) return;
          const completed = new Set(error.completed.map(recipientKey));
          form.setFieldValue("recipients", (selected) =>
            selected.filter((entry) => !completed.has(recipientKey(entry))),
          );
        },
      });
    },
    onSubmitInvalid: () => document.getElementById(unfinishedRecipient.id)?.focus(),
  });
  const recipients = useSelector(form.store, (state) => state.values.recipients);
  // Partner people are typed by email; the server adds them only from organizations the channel
  // is shared with.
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
  const title = name ? `Add ${target} to ${name}` : `Add ${target}`;
  let saveLabel = canAddPeople ? "Add people" : "Add agents";
  if (recipients.length) saveLabel = `Add ${recipientSummary(recipients)}`;
  return (
    <FormDialog
      title={title}
      description={description}
      saveLabel={saveLabel}
      pending={pending}
      disabled={!recipients.length && !unfinishedRecipient.pendingText.trim()}
      status={recipients.length ? `${recipients.length} chosen` : null}
      error={error}
      errorDescription={
        error instanceof AddMembersError
          ? `${error.completed.length ? `${error.completed.length} added. ` : ""}${actionErrorMessage(
              error.cause instanceof Error ? error.cause : new Error(),
              "We couldn’t add everyone. Review the remaining people and try again.",
            )}`
          : "We couldn’t load people to add. Try again."
      }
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
            people={people}
            agents={agents}
            allowEmail={partnerEmails}
            disabled={pending}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}
