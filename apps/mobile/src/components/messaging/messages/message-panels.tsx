import { MessageEditSheet } from "./message-edit-sheet";
import { MoveThreadSheet } from "./move-thread-sheet";
import { ReactionPeopleSheet } from "./reactions/reaction-people-sheet";
import { ReactionPicker } from "./reactions/reaction-picker";
import { LinkRecordSheet } from "./record-links/link-record-sheet";
import { useMessageChanges } from "@/features/messaging/queries/messages/use-message-mutations";
import type { ReferenceLabels } from "@/features/messaging/references/token-draft";
import type { Message } from "@/features/messaging/types";
import { ConfirmSheet } from "@/features/records/ui/sheet";

export type Panel =
  | { kind: "actions" | "edit" | "delete" | "link" | "reaction-picker" | "move" }
  | { kind: "reactions"; emoji: string };

/**
 * A message's sheets other than its actions. Each mounts only while it is open, with the
 * mutations it needs, so a timeline's rows hold none of them.
 */
export function MessagePanel({
  panel,
  organizationId,
  conversationId,
  message,
  labels,
  linkedIds,
  reacted,
  onReact,
  onOpenMessage,
  onClose,
}: {
  panel: Exclude<Panel, { kind: "actions" }>;
  organizationId: string;
  conversationId: string;
  message: Message;
  labels: ReferenceLabels;
  linkedIds: string[];
  reacted: ReadonlySet<string>;
  onReact: (emoji: string) => void;
  onOpenMessage?: (conversationId: string, messageId: string) => void;
  onClose: () => void;
}) {
  const { edit, remove } = useMessageChanges(organizationId, message.id);
  switch (panel.kind) {
    case "actions":
      return null;
    case "reaction-picker":
      return (
        <ReactionPicker
          reacted={reacted}
          onClose={onClose}
          onPick={(emoji) => {
            onClose();
            onReact(emoji);
          }}
        />
      );
    case "edit":
      return (
        <MessageEditSheet
          organizationId={organizationId}
          conversationId={conversationId}
          body={message.body}
          labels={labels}
          hasAttachments={message.attachments.length > 0}
          pending={edit.isPending}
          error={edit.error}
          onSave={(body) => edit.mutate(body, { onSuccess: onClose })}
          onClose={onClose}
        />
      );
    case "delete":
      return (
        <ConfirmSheet
          title="Delete message?"
          description="The text, files, and thread replies will be removed. Thread links and linked work will remain with deleted message placeholders."
          confirmLabel="Delete message"
          destructive
          pending={remove.isPending}
          error={remove.error}
          onCancel={onClose}
          onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
        />
      );
    case "link":
      return (
        <LinkRecordSheet
          organizationId={organizationId}
          messageId={message.id}
          linkedIds={linkedIds}
          onClose={onClose}
        />
      );
    case "move":
      return (
        <MoveThreadSheet
          organizationId={organizationId}
          conversationId={conversationId}
          messageId={message.id}
          onOpen={onOpenMessage}
          onClose={onClose}
        />
      );
    case "reactions":
      return (
        <ReactionPeopleSheet
          organizationId={organizationId}
          messageId={message.id}
          reactions={message.reactions}
          initialEmoji={panel.emoji}
          onClose={onClose}
        />
      );
  }
}
