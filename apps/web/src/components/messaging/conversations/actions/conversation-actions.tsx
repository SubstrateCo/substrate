import { humanMembers } from "@substrate/contracts/messaging/conversations";
import { canLeave, isOwner, ownerCandidates } from "@substrate/contracts/messaging/permissions";
import { conversationLevel } from "@substrate/contracts/notifications/alerts";
import { defaultWorkspaceNotificationPreferences } from "@substrate/contracts/notifications/preferences";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { focusConversationSidebar } from "../sidebar/conversation-sidebar-focus";
import { ConversationActionsMenu } from "./conversation-actions-menu";
import { DeleteConversationDialog } from "./delete-conversation-dialog";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SelectField } from "@/components/forms/select-field";
import { SharingManager } from "@/components/messaging/sharing/sharing-manager";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { muteState, muteUntil } from "@/lib/notifications/mute";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import { deleteImpactQueryOptions } from "@/queries/messaging/options";
import {
  conversationNotificationPreferencesOptions,
  useUpdateConversationNotificationPreferences,
  workspaceNotificationPreferencesOptions,
} from "@/queries/notifications/preferences";
import { toast } from "sonner";

type Dialog = "leave" | "transfer" | "delete" | "sharing";

const settingError = () => toast.error("We couldn’t change this setting. Try again.");

function leaveConsequence(publicChannel: boolean) {
  return publicChannel
    ? "It leaves your sidebar and you stop getting reply alerts. Mentions still reach you. You can still open it from links and search, and posting rejoins it."
    : "You lose access to its messages. A member who can manage it must add you back.";
}

export function ConversationActions({
  conversation,
  onRemoved,
}: {
  conversation: Conversation;
  onRemoved: () => Promise<void> | void;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const {
    value: dialog,
    open,
    close,
    restoreFocus,
  } = useStateDialog<Dialog>(focusConversationSidebar);
  const { remove, leave, transfer } = useConversationManagement(organizationId, onRemoved);
  const impact = useQuery({
    ...deleteImpactQueryOptions(organizationId, conversation.id),
    enabled: dialog === "delete",
  });
  const name = conversationTextLabel(conversation);
  const candidates = humanMembers(ownerCandidates(conversation));
  const leaveLabel = conversation.kind === "channel" ? "Leave channel" : "Leave group";
  let deleteLabel = "Delete conversation";
  if (conversation.kind === "channel") deleteLabel = "Delete channel";
  else if (conversation.kind === "group") deleteLabel = "Delete group";

  const [wantedFor, setWantedFor] = useState<string>();
  const member = conversation.joined;
  const load = wantedFor === conversation.id;
  const own = useQuery({
    ...conversationNotificationPreferencesOptions(userId, organizationId, conversation.id),
    enabled: member && load,
  });
  const workspace = useQuery({
    ...workspaceNotificationPreferencesOptions(userId, organizationId),
    enabled: member && load && conversation.kind === "channel",
  });
  const update = useUpdateConversationNotificationPreferences(
    userId,
    organizationId,
    conversation.id,
  );
  const channels = workspace.data?.channels ?? defaultWorkspaceNotificationPreferences.channels;

  const owner = isOwner(conversation, userId);
  const publicChannel = conversation.kind === "channel" && !conversation.private;
  const confirmLeave = (newOwnerUserId?: string) =>
    leave.mutate(
      { conversationId: conversation.id, newOwnerUserId },
      { onSuccess: () => toast.success(`You left ${name}`) },
    );
  let leaveDialog: ReactNode;
  if (owner && candidates.length > 0)
    leaveDialog = (
      <OwnerDialog
        title={`Leave ${name}?`}
        description={`You own this conversation, so choose who owns it after you leave. ${leaveConsequence(publicChannel)}`}
        confirmLabel={leaveLabel}
        destructive
        candidates={candidates}
        pending={leave.isPending}
        error={leave.error}
        onClose={close}
        onRestoreFocus={restoreFocus}
        onConfirm={confirmLeave}
      />
    );
  else if (owner)
    leaveDialog = (
      <ConfirmDialog
        title={`You can’t leave ${name}`}
        description="You are the last member. Delete the conversation instead."
        onClose={close}
        onRestoreFocus={restoreFocus}
      />
    );
  else
    leaveDialog = (
      <ConfirmDialog
        title={`Leave ${name}?`}
        description={leaveConsequence(publicChannel)}
        confirmLabel={leaveLabel}
        destructive
        pending={leave.isPending}
        error={leave.error}
        onConfirm={() => confirmLeave()}
        onClose={close}
        onRestoreFocus={restoreFocus}
      />
    );

  return (
    <>
      <ConversationActionsMenu
        leaveLabel={leaveLabel}
        deleteLabel={deleteLabel}
        notifications={
          member
            ? {
                defaultLevel: conversationLevel(conversation.kind, null, channels),
                level: own.data?.level,
                mute: own.data ? muteState(own.data.mutedUntil) : undefined,
                pending: update.isPending,
                onLevel: (level) => update.mutate({ level }, { onError: settingError }),
                onMute: (choice) =>
                  update.mutate({ mutedUntil: muteUntil(choice) }, { onError: settingError }),
              }
            : undefined
        }
        onIntent={() => setWantedFor(conversation.id)}
        onSharing={conversation.canShare ? () => open("sharing") : undefined}
        onLeave={canLeave(conversation) ? () => open("leave") : undefined}
        onTransfer={conversation.canManage ? () => open("transfer") : undefined}
        onDelete={conversation.canDelete ? () => open("delete") : undefined}
      />
      {dialog === "sharing" && (
        <SharingManager
          organizationId={organizationId}
          conversationId={conversation.id}
          name={name}
          onClose={close}
          onRestoreFocus={restoreFocus}
        />
      )}
      {dialog === "leave" && leaveDialog}
      {dialog === "transfer" && (
        <OwnerDialog
          title={`Change the owner of ${name}`}
          description="The new owner can add people, change the owner, and delete the conversation."
          confirmLabel="Change owner"
          candidates={candidates}
          pending={transfer.isPending}
          error={transfer.error}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onConfirm={(newOwner) =>
            transfer.mutate(
              { conversationId: conversation.id, userId: newOwner },
              {
                onSuccess: () => {
                  toast.success("Owner changed");
                  close();
                },
              },
            )
          }
        />
      )}
      {dialog === "delete" && (
        <DeleteConversationDialog
          name={name}
          deleteLabel={deleteLabel}
          linkedWork={impact.data?.linkedWork}
          pending={remove.isPending}
          error={remove.error ?? impact.error}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onConfirm={() =>
            remove.mutate(conversation.id, { onSuccess: () => toast.success(`${name} deleted`) })
          }
        />
      )}
    </>
  );
}

function OwnerDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  candidates,
  pending,
  error,
  onConfirm,
  onClose,
  onRestoreFocus,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  candidates: { userId: string; name: string }[];
  pending: boolean;
  error: Error | null;
  onConfirm: (userId: string) => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const [owner, setOwner] = useState<string>();
  return (
    <ConfirmDialog
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      destructive={destructive}
      confirmDisabled={!owner}
      status={owner ? "" : "Choose a new owner"}
      pending={pending}
      error={error}
      onConfirm={() => owner && onConfirm(owner)}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
    >
      <SelectField
        label="New owner"
        value={owner ?? ""}
        onChange={setOwner}
        placeholder="Choose a member"
        options={candidates.map((person) => ({ value: person.userId, label: person.name }))}
      />
    </ConfirmDialog>
  );
}
