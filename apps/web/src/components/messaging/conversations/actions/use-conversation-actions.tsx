import { canLeave, isOwner, ownerCandidates } from "@substrate/contracts/messaging/permissions";
import { conversationLevel } from "@substrate/contracts/notifications/alerts";
import { defaultWorkspaceNotificationPreferences } from "@substrate/contracts/notifications/preferences";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { focusConversationSidebar } from "../sidebar/conversation-sidebar-focus";
import type { ConversationActionItemsProps } from "./conversation-actions-menu";
import { DeleteConversationDialog } from "./delete-conversation-dialog";
import { OwnerDialog, type OwnerCandidate } from "./owner-dialog";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SharingManager } from "@/components/messaging/sharing/sharing-manager";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { conversationTextLabel, type Conversation } from "@/lib/messaging/conversations";
import { muteState, muteUntil } from "@/lib/notifications/mute";
import { useConversationManagement } from "@/queries/messaging/conversations/management";
import { conversationMembersOptions, deleteImpactQueryOptions } from "@/queries/messaging/options";
import {
  conversationNotificationPreferencesOptions,
  useUpdateConversationNotificationPreferences,
  workspaceNotificationPreferencesOptions,
} from "@/queries/notifications/preferences";
import { toast } from "sonner";

type Dialog = "leave" | "transfer" | "delete" | "sharing" | "archive";

const settingError = () => toast.error("We couldn’t change this setting. Try again.");

function leaveConsequence(publicChannel: boolean) {
  return publicChannel
    ? "It leaves your sidebar and you stop getting reply alerts. Mentions still reach you. You can still open it from links and search, and posting rejoins it."
    : "You lose access to its messages. A member who can manage it must add you back.";
}

/** Whether a menu has any of the conversation's own actions to show. */
export function hasConversationActions({
  notifications,
  onLeave,
  onTransfer,
  onDelete,
  onSharing,
  onArchive,
}: ConversationActionItemsProps) {
  return [notifications, onLeave, onTransfer, onDelete, onSharing, onArchive].some(Boolean);
}

/**
 * A conversation's own actions and their dialogs, for the conversation header and its sidebar
 * row. Notification settings load only once a menu shows interest.
 */
export function useConversationActions(
  conversation: Conversation,
  onRemoved: () => Promise<void> | void,
) {
  const { organizationId, userId } = useWorkspaceScope();
  const {
    value: dialog,
    open,
    close,
    restoreFocus,
  } = useStateDialog<Dialog>(focusConversationSidebar);
  const { remove, leave, transfer, archive } = useConversationManagement(organizationId, onRemoved);
  const impact = useQuery({
    ...deleteImpactQueryOptions(organizationId, conversation.id),
    enabled: dialog === "delete",
  });
  const name = conversationTextLabel(conversation);
  // The list carries no channel people, and each sidebar row runs this: read them for a dialog only.
  const channel = conversation.kind === "channel";
  const people = useQuery({
    ...conversationMembersOptions(organizationId, conversation.id),
    enabled: channel && (dialog === "leave" || dialog === "transfer"),
  });
  const membersPending = channel && people.isPending;
  const members = (channel && people.data) || conversation.members;
  const candidates: OwnerCandidate[] = ownerCandidates({ ...conversation, members }).flatMap(
    (member) =>
      member.type === "human" && member.userId
        ? [{ userId: member.userId, name: member.name, image: member.image }]
        : [],
  );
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

  const items: ConversationActionItemsProps = {
    leaveLabel,
    deleteLabel,
    notifications: member
      ? {
          defaultLevel: conversationLevel(conversation.kind, null, channels),
          level: own.data?.level,
          mute: own.data ? muteState(own.data.mutedUntil) : undefined,
          pending: update.isPending,
          onLevel: (level) => update.mutate({ level }, { onError: settingError }),
          onMute: (choice) =>
            update.mutate({ mutedUntil: muteUntil(choice) }, { onError: settingError }),
        }
      : undefined,
    onIntent: () => setWantedFor(conversation.id),
    onSharing: conversation.canShare ? () => open("sharing") : undefined,
    onLeave: canLeave(conversation) ? () => open("leave") : undefined,
    onTransfer: conversation.canManage ? () => open("transfer") : undefined,
    onDelete: conversation.canDelete ? () => open("delete") : undefined,
    onArchive: conversation.canArchive ? () => open("archive") : undefined,
    archived: conversation.archived,
  };
  const dialogs = (
    <>
      {dialog === "archive" && (
        <ConfirmDialog
          title={`${conversation.archived ? "Restore" : "Archive"} ${name}?`}
          description={
            conversation.archived
              ? "The channel becomes active again. Existing access stays unchanged."
              : "History and access stay unchanged. Existing calls and agent work can finish. New activity is disabled."
          }
          confirmLabel={conversation.archived ? "Restore channel" : "Archive channel"}
          pending={archive.isPending}
          error={archive.error}
          onClose={close}
          onRestoreFocus={restoreFocus}
          onConfirm={() =>
            archive.mutate(
              { conversationId: conversation.id, archived: !conversation.archived },
              { onSuccess: close },
            )
          }
        />
      )}
      {dialog === "sharing" && (
        <SharingManager
          organizationId={organizationId}
          conversationId={conversation.id}
          name={name}
          onClose={close}
          onRestoreFocus={restoreFocus}
        />
      )}
      {dialog === "leave" && !membersPending && leaveDialog}
      {dialog === "transfer" && !membersPending && (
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
  return { items, dialogs };
}
