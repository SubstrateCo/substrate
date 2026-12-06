import type { Message } from "@/api/messaging/requests";
import type { ContextAction } from "@/components/layout/actions/action-context-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCopyText } from "@/hooks/use-copy-text";
import { useRecordUrl } from "@/hooks/use-record-url";
import { messageLink } from "@/lib/navigation/record-links";
import {
  ArrowRightLeft,
  CircleCheck,
  Copy,
  Link2,
  MessageSquare,
  Pencil,
  RotateCcw,
  Smile,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

/**
 * `afterClose` actions open something that takes focus, such as the inline editor. They run
 * once the menu or sheet has closed, because its focus trap would pull focus back.
 */
export type MessageAction = ContextAction & { afterClose?: boolean };

/**
 * The actions for one message, in groups. The touch sheet adds Reply in thread, which the
 * toolbar shows on its own.
 */
export function useMessageActions({
  message,
  canPost,
  touch,
  onThread,
  onReactions,
  onLink,
  onEdit,
  onDelete,
  onSettle,
  onMove,
}: {
  message: Message;
  canPost: boolean;
  touch: boolean;
  onThread?: (id: string) => void;
  onReactions: () => void;
  onLink: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Settles an open root message, or reopens a settled one. */
  onSettle: () => void;
  /** Moves a root message and its replies to another channel. Set only in a channel. */
  onMove?: () => void;
}): MessageAction[][] {
  const { organizationId } = useWorkspaceScope();
  const recordUrl = useRecordUrl();
  const copyText = useCopyText();
  const copy = (text: string, copied: string, failed: string) =>
    copyText.mutate(text, {
      onSuccess: () => toast.success(copied),
      onError: () => toast.error(failed),
    });
  const live = !message.deletedAt;
  const modifiable = canPost && message.canModify;
  const actions: (MessageAction | false | undefined)[] = [
    touch &&
      onThread && {
        label: "Reply in thread",
        icon: MessageSquare,
        onSelect: () => onThread(message.id),
      },
    live && {
      label: "Copy message",
      icon: Copy,
      onSelect: () => copy(message.body, "Message copied", "Couldn't copy message"),
    },
    !!message.reactions.length && { label: "View reactions", icon: Smile, onSelect: onReactions },
    canPost && live && { label: "Link records", icon: Link2, onSelect: onLink },
    canPost &&
      live &&
      !message.threadId &&
      (message.settledAt
        ? { label: "Reopen thread", icon: RotateCcw, onSelect: onSettle }
        : { label: "Settle thread", icon: CircleCheck, onSelect: onSettle }),
    canPost &&
      live &&
      !message.threadId &&
      onMove && { label: "Move to channel…", icon: ArrowRightLeft, onSelect: onMove },
    {
      label: "Copy message link",
      icon: Copy,
      onSelect: () =>
        copy(
          recordUrl(messageLink(organizationId, message.conversationId, message.id)),
          "Link copied",
          "Couldn't copy link",
        ),
    },
    modifiable && { label: "Edit message", icon: Pencil, onSelect: onEdit, afterClose: true },
  ];
  return [
    actions.filter((action) => !!action),
    modifiable
      ? [{ label: "Delete message", icon: Trash2, onSelect: onDelete, destructive: true }]
      : [],
  ];
}
