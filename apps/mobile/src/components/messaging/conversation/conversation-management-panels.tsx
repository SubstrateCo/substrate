import { SharingSheet } from "../sharing/sharing-sheet";
import { haptic } from "@/components/ui/haptics";
import {
  leaveOwnerCandidates,
  ownerCandidates,
} from "@/features/messaging/conversations/conversation-access";
import {
  conversationLabel,
  leaveConsequence,
} from "@/features/messaging/conversations/conversation-rules";
import {
  useConversationManagement,
  useDeleteImpact,
} from "@/features/messaging/queries/conversations/use-conversation-management";
import { useConversationMembers } from "@/features/messaging/queries/conversations/use-conversations";
import type { Conversation } from "@/features/messaging/types";
import { ConfirmSheet, PickerSheet } from "@/features/records/ui/sheet";
import { captureToast } from "@/lib/toast";

export type ManagementPanel =
  | { kind: "sharing" }
  | { kind: "leave"; newOwnerUserId?: string }
  | { kind: "pick-owner"; purpose: "leave" | "transfer" }
  | { kind: "transfer"; userId: string; name: string }
  | { kind: "delete" };

/** What Leave opens: a new owner to choose first, when the person owns the conversation. */
export function leavePanel(
  conversation: Conversation,
  members: Conversation["members"],
  viewerId: string,
): ManagementPanel {
  return leaveOwnerCandidates({ ...conversation, members }, viewerId).length
    ? { kind: "pick-owner", purpose: "leave" }
    : { kind: "leave" };
}

/**
 * The sheets behind a conversation's own actions: sharing, leaving, changing the owner and
 * deleting. The conversation's details and its row in the Messages list both open them.
 */
export function ConversationManagementPanel({
  organizationId,
  conversation,
  viewerId,
  panel,
  onPanel,
  onClose,
  onRemoved,
}: {
  organizationId: string;
  conversation: Conversation;
  viewerId: string;
  panel: ManagementPanel;
  onPanel: (panel: ManagementPanel | undefined) => void;
  onClose: () => void;
  /** The person left or deleted the conversation. */
  onRemoved?: () => void;
}) {
  const manage = useConversationManagement(organizationId, conversation.id);
  const impact = useDeleteImpact(organizationId, conversation.id, panel.kind === "delete");
  const members = useConversationMembers(organizationId, conversation) ?? conversation.members;
  const withMembers = { ...conversation, members };
  const name = conversationLabel(conversation);
  const kindNoun = conversation.kind === "channel" ? "channel" : "group";
  const removed = (message: string) => {
    haptic("success");
    captureToast().success(message);
    onClose();
    onRemoved?.();
  };
  switch (panel.kind) {
    case "sharing":
      return (
        <SharingSheet
          organizationId={organizationId}
          conversationId={conversation.id}
          name={name}
          onClose={onClose}
        />
      );
    case "pick-owner": {
      const candidates =
        panel.purpose === "leave"
          ? leaveOwnerCandidates(withMembers, viewerId)
          : ownerCandidates(withMembers);
      return (
        <PickerSheet
          title={panel.purpose === "leave" ? "Choose a new owner" : `Change the owner of ${name}`}
          choices={candidates.map((person) => ({ value: person.userId, label: person.name }))}
          value={undefined}
          onSelect={(userId) => {
            const person = members.find((member) => member.userId === userId);
            onPanel(
              panel.purpose === "leave"
                ? { kind: "leave", newOwnerUserId: userId }
                : { kind: "transfer", userId, name: person?.name ?? "this person" },
            );
          }}
          onClose={() => onPanel(undefined)}
        />
      );
    }
    case "transfer":
      return (
        <ConfirmSheet
          title={`Make ${panel.name} the owner?`}
          description="The new owner can add people, change the owner, and delete the conversation."
          confirmLabel="Change owner"
          pending={manage.transfer.isPending}
          error={manage.transfer.error}
          onCancel={onClose}
          onConfirm={() =>
            manage.transfer.mutate(panel.userId, {
              onSuccess: () => {
                captureToast().success("Owner changed");
                onClose();
              },
            })
          }
        />
      );
    case "leave":
      return (
        <ConfirmSheet
          title={`Leave ${name}?`}
          description={`${leaveConsequence(conversation)}${panel.newOwnerUserId ? " Ownership moves to the person you chose." : ""}`}
          confirmLabel={`Leave ${kindNoun}`}
          destructive
          pending={manage.leave.isPending}
          error={manage.leave.error}
          onCancel={onClose}
          onConfirm={() =>
            manage.leave.mutate(panel.newOwnerUserId, {
              onSuccess: () => removed(`You left ${name}`),
            })
          }
        />
      );
    case "delete":
      return (
        <ConfirmSheet
          title={`Delete ${name}?`}
          description={`Its messages are deleted for everyone.${impact.data?.linkedWork ? ` ${impact.data.linkedWork} linked records stay, without this conversation.` : ""}`}
          confirmLabel={`Delete ${kindNoun}`}
          destructive
          pending={manage.remove.isPending || impact.isPending}
          error={manage.remove.error ?? impact.error}
          onCancel={onClose}
          onConfirm={() =>
            manage.remove.mutate(undefined, { onSuccess: () => removed(`${name} deleted`) })
          }
        />
      );
  }
}
