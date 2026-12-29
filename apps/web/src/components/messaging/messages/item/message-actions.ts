import { useContext } from "react";

import type { Message } from "@/api/messaging/requests";
import type { ContextAction } from "@/components/layout/actions/action-context-menu";
import { ReplyTarget } from "@/components/messaging/threads/reply-target";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useShareLink } from "@/hooks/navigation/use-share-link";
import { messageLink } from "@/lib/navigation/record-links";
import {
  ArrowRightLeft,
  CircleCheck,
  Copy,
  Link2,
  MessageSquare,
  Pencil,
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

type MessageActions = {
  message: Message;
  canPost: boolean;
  touch: boolean;
  onThread?: (id: string) => void;
  onReactions: () => void;
  onLink: () => void;
  onEdit: () => void;
  onDelete: () => void;
  /** Settles an open root message. */
  onSettle: () => void;
  /** Moves a root message and its replies to another channel. Set only in a channel. */
  onMove?: () => void;
};

async function copyMessage(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Message copied");
  } catch {
    toast.error("Couldn't copy message");
  }
}

/** The touch sheet adds reply shortcuts, which the toolbar shows on its own. */
function shortcuts(
  { message, touch, onThread }: MessageActions,
  organizationId: string,
  reply: ((id: string) => void) | null,
  shareLink: ReturnType<typeof useShareLink>,
): MessageAction[] {
  const actions: MessageAction[] = [];
  if (reply)
    actions.push({
      label: "Reply to this message",
      shortcut: "Reply",
      icon: Reply,
      onSelect: () => reply(message.id),
      afterClose: true,
    });
  if (touch && onThread)
    actions.push({
      label: "Reply in thread",
      shortcut: reply ? "Thread" : "Reply in thread",
      icon: MessageSquare,
      onSelect: () => onThread(message.id),
    });
  if (message.body)
    actions.push({
      label: "Copy message",
      shortcut: "Copy",
      icon: Copy,
      onSelect: () => void copyMessage(message.body),
    });
  if (touch && shareLink)
    actions.push({
      label: "Share message link",
      shortcut: "Share link",
      icon: Share2,
      onSelect: () =>
        void shareLink(
          messageLink(organizationId, message.conversationId, message.id, undefined, "auto"),
          "Couldn’t share message link",
        ),
    });
  return actions;
}

export function useMessageActions(props: MessageActions): MessageAction[][] {
  const { message, canPost, onReactions, onLink, onSettle, onMove, onEdit, onDelete } = props;
  const shareLink = useShareLink();
  const { organizationId } = useWorkspaceScope();
  const reply = useContext(ReplyTarget);
  if (message.deletedAt) return [[], []];
  const actions = shortcuts(
    props,
    organizationId,
    props.touch && canPost ? reply : null,
    shareLink,
  );
  if (message.reactions.length)
    actions.push({ label: "View reactions", icon: Smile, onSelect: onReactions });
  if (!canPost) return [actions, []];

  actions.push({ label: "Link records", icon: Link2, onSelect: onLink });
  if (!message.threadId)
    actions.push({ label: "Settle thread", icon: CircleCheck, onSelect: onSettle });
  if (onMove) actions.push({ label: "Move messages…", icon: ArrowRightLeft, onSelect: onMove });
  if (!message.canModify) return [actions, []];

  actions.push({ label: "Edit message", icon: Pencil, onSelect: onEdit, afterClose: true });
  return [
    actions,
    [{ label: "Delete message", icon: Trash2, onSelect: onDelete, destructive: true }],
  ];
}
