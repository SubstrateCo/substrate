import { useContext } from "react";

import type { Message } from "@/api/messaging/requests";
import type { ContextAction } from "@/components/layout/actions/action-context-menu";
import { ReplyTarget } from "@/components/messaging/threads/reply-target";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCopyText } from "@/hooks/use-copy-text";
import { useShareLink } from "@/hooks/use-share-link";
import { messageLink } from "@/lib/navigation/record-links";
import {
  ArrowRightLeft,
  CircleCheck,
  Copy,
  Link2,
  MessageSquare,
  Pencil,
  RotateCcw,
  Reply,
  Share2,
  Smile,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

/**
 * `afterClose` actions open something that takes focus, such as the inline editor. They run
 * once the menu or sheet has closed, because its focus trap would pull focus back.
 */
export type MessageAction = ContextAction & {
  afterClose?: boolean;
  shortcut?: "Reply" | "Thread" | "Reply in thread" | "Copy" | "Share link";
};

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
  const copyText = useCopyText();
  const shareLink = useShareLink();
  const { organizationId } = useWorkspaceScope();
  const reply = useContext(ReplyTarget);
  const copy = (text: string, copied: string, failed: string) =>
    copyText.mutate(text, {
      onSuccess: () => toast.success(copied),
      onError: () => toast.error(failed),
    });
  const live = !message.deletedAt;
  const modifiable = canPost && message.canModify;
  const actions: (MessageAction | false | undefined)[] = [
    touch &&
      canPost &&
      live &&
      !!reply && {
        label: "Reply to this message",
        shortcut: "Reply",
        icon: Reply,
        onSelect: () => reply(message.id),
        afterClose: true,
      },
    touch &&
      onThread && {
        label: "Reply in thread",
        shortcut: canPost && live && reply ? "Thread" : "Reply in thread",
        icon: MessageSquare,
        onSelect: () => onThread(message.id),
      },
    live &&
      !!message.body && {
        label: "Copy message",
        shortcut: "Copy",
        icon: Copy,
        onSelect: () => copy(message.body, "Message copied", "Couldn't copy message"),
      },
    live &&
      touch &&
      shareLink && {
        label: "Share message link",
        shortcut: "Share link",
        icon: Share2,
        onSelect: () =>
          void shareLink(
            messageLink(organizationId, message.conversationId, message.id, undefined, "auto"),
            "Couldn’t share message link",
          ),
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
    modifiable && { label: "Edit message", icon: Pencil, onSelect: onEdit, afterClose: true },
  ];
  return [
    actions.filter((action) => !!action),
    modifiable
      ? [{ label: "Delete message", icon: Trash2, onSelect: onDelete, destructive: true }]
      : [],
  ];
}
