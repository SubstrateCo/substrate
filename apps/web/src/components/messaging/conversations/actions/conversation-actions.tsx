import { canLeave, isOwner, ownerCandidates } from "@substrate/contracts/messaging/permissions";
import { conversationLevel } from "@substrate/contracts/notifications/alerts";
import { defaultWorkspaceNotificationPreferences } from "@substrate/contracts/notifications/preferences";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { focusConversationSidebar } from "../sidebar/sidebar-groups";
import {
  ConversationActionsMenu,
  type ConversationActionItemsProps,
} from "./conversation-actions-menu";
import { DeleteConversationDialog } from "./delete-conversation-dialog";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { SharingManager } from "@/components/messaging/sharing/sharing-manager";
import { ActorSelectField } from "@/components/people/actor-select-field";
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
type OwnerCandidate = { userId: string; name: string; image?: string | null };

function OwnerDialog({
  candidates,
  pending,
  onConfirm,
  ...dialog
}: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  candidates: OwnerCandidate[];
  pending: boolean;
  error: Error | null;
  onConfirm: (userId: string) => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const [owner, setOwner] = useState<string>();
  return (
    <ConfirmDialog
      {...dialog}
      confirmDisabled={!owner}
      status={owner ? "" : "Choose a new owner"}
      pending={pending}
      onConfirm={() => owner && onConfirm(owner)}
    >
      <ActorSelectField
        label="New owner"
        placeholder="Choose a member"
        value={owner ?? null}
        unassigned={false}
        searchLabel="Search members"
        actors={candidates.map((person) => ({ ...person, entityId: person.userId }))}
        onChange={(next) => setOwner(next ?? undefined)}
        disabled={pending}
      />
    </ConfirmDialog>
  );
}

/** Notification settings load only once the header menu shows interest. */
function useNotificationMenu(
  userId: string,
  organizationId: string,
  { id, joined, kind }: Conversation,
): Pick<ConversationActionItemsProps, "notifications" | "onIntent"> {
  const [wantedFor, setWantedFor] = useState<string>();
  const enabled = joined && wantedFor === id;
  const own = useQuery({
    ...conversationNotificationPreferencesOptions(userId, organizationId, id),
    enabled,
  });
  const workspace = useQuery({
    ...workspaceNotificationPreferencesOptions(userId, organizationId),
    enabled: enabled && kind === "channel",
  });
  const update = useUpdateConversationNotificationPreferences(userId, organizationId, id);
  const channels = workspace.data?.channels ?? defaultWorkspaceNotificationPreferences.channels;
  return {
    onIntent: () => setWantedFor(id),
    notifications: joined
      ? {
          defaultLevel: conversationLevel(kind, null, channels),
          level: own.data?.level,
          mute: own.data ? muteState(own.data.mutedUntil) : undefined,
          pending: update.isPending,
          onLevel: (level) => update.mutate({ level }),
          onMute: (choice) => update.mutate({ mutedUntil: muteUntil(choice) }),
        }
      : undefined,
  };
}

export function ConversationActions({
  conversation,
  onRemoved,
  leading,
}: {
  conversation: Conversation;
  onRemoved: () => Promise<void> | void;
  leading: ReactNode;
}) {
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
  const channel = conversation.kind === "channel";
  const leaveLabel = channel ? "Leave channel" : "Leave group";
  let deleteLabel = "Delete conversation";
  if (channel) deleteLabel = "Delete channel";
  else if (conversation.kind === "group") deleteLabel = "Delete group";

  const notificationMenu = useNotificationMenu(userId, organizationId, conversation);
  const archiveAction = conversation.archived ? "Restore" : "Archive";

  const dismissal = { onClose: close, onRestoreFocus: restoreFocus };
  return (
    <>
      <ConversationActionsMenu
        leading={leading}
        leaveLabel={leaveLabel}
        deleteLabel={deleteLabel}
        {...notificationMenu}
        onSharing={conversation.canShare ? () => open("sharing") : undefined}
        onLeave={canLeave(conversation) ? () => open("leave") : undefined}
        onTransfer={conversation.canManage ? () => open("transfer") : undefined}
        onDelete={conversation.canDelete ? () => open("delete") : undefined}
        onArchive={conversation.canArchive ? () => open("archive") : undefined}
        archived={conversation.archived}
      />
      {dialog === "archive" && (
        <ConfirmDialog
          title={`${archiveAction} ${name}?`}
          description={
            conversation.archived
              ? "The channel becomes active again. Existing access stays unchanged."
              : "History and access stay unchanged. Existing calls and agent work can finish. New activity is disabled."
          }
          confirmLabel={`${archiveAction} channel`}
          pending={archive.isPending}
          error={archive.error}
          {...dismissal}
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
          {...dismissal}
        />
      )}
      {(dialog === "leave" || dialog === "transfer") && (
        <OwnershipDialog
          key={dialog}
          action={dialog}
          conversation={conversation}
          leaveLabel={leaveLabel}
          leave={leave}
          transfer={transfer}
          {...dismissal}
        />
      )}
      {dialog === "delete" && (
        <DeleteConversationDialog
          name={name}
          deleteLabel={deleteLabel}
          linkedWork={impact.data?.linkedWork}
          pending={remove.isPending}
          error={remove.error ?? impact.error}
          {...dismissal}
          onConfirm={() =>
            remove.mutate(conversation.id, { onSuccess: () => toast.success(`${name} deleted`) })
          }
        />
      )}
    </>
  );
}

function OwnershipDialog({
  action,
  conversation,
  leaveLabel,
  leave,
  transfer,
  ...dismissal
}: Pick<ReturnType<typeof useConversationManagement>, "leave" | "transfer"> & {
  action: "leave" | "transfer";
  conversation: Conversation;
  leaveLabel: string;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const channel = conversation.kind === "channel";
  const name = conversationTextLabel(conversation);
  const people = useQuery({
    ...conversationMembersOptions(organizationId, conversation.id),
    enabled: channel,
  });
  if (channel && people.isPending) return null;
  const members = (channel && people.data) || conversation.members;
  const candidates = ownerCandidates({ ...conversation, members }).flatMap((m) =>
    m.type === "human" && m.userId ? [{ userId: m.userId, name: m.name, image: m.image }] : [],
  );
  if (action === "transfer")
    return (
      <OwnerDialog
        title={`Change the owner of ${name}`}
        description="The new owner can add people, change the owner, and delete the conversation."
        confirmLabel="Change owner"
        candidates={candidates}
        pending={transfer.isPending}
        error={transfer.error}
        {...dismissal}
        onConfirm={(userId) =>
          transfer.mutate(
            { conversationId: conversation.id, userId },
            {
              onSuccess: () => {
                toast.success("Owner changed");
                dismissal.onClose();
              },
            },
          )
        }
      />
    );
  const owner = isOwner(conversation, userId);
  if (owner && !candidates.length)
    return (
      <ConfirmDialog
        title={`You can’t leave ${name}`}
        description="You are the last member. Delete the conversation instead."
        {...dismissal}
      />
    );
  const leaveDescription =
    channel && !conversation.private
      ? "It leaves your sidebar and you stop getting reply alerts. Mentions still reach you. You can still open it from links and search, and posting rejoins it."
      : "You lose access to its messages. A member who can manage it must add you back.";
  const leaveProps = {
    ...dismissal,
    title: `Leave ${name}?`,
    description: leaveDescription,
    confirmLabel: leaveLabel,
    destructive: true,
    pending: leave.isPending,
    error: leave.error,
  };
  const confirmLeave = (newOwnerUserId?: string) =>
    leave.mutate(
      { conversationId: conversation.id, newOwnerUserId },
      { onSuccess: () => toast.success(`You left ${name}`) },
    );

  if (!owner) return <ConfirmDialog {...leaveProps} onConfirm={() => confirmLeave()} />;
  return (
    <OwnerDialog
      {...leaveProps}
      description={`You own this conversation, so choose who owns it after you leave. ${leaveDescription}`}
      candidates={candidates}
      onConfirm={confirmLeave}
    />
  );
}
