import type { Message } from "@/api/messaging/requests";
import type { ContextAction } from "@/components/layout/actions/action-context-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCopyText } from "@/hooks/use-copy-text";
import { useRecordUrl } from "@/hooks/use-record-url";
import { messageLink } from "@/lib/navigation/record-links";
import { ClipboardCopy, Copy, Link2, MessageSquare, Pencil, Smile, Trash2 } from "lucide-react";
import { toast } from "sonner";

/**
 * `afterClose` actions open something that takes focus, such as the inline editor. They run
 * once the menu or sheet has closed, because its focus trap would pull focus back.
 */
export type MessageAction = ContextAction & { afterClose?: boolean };

/**
 * The actions for one message, in groups. The touch sheet adds Reply in thread, which the
 * toolbar shows on its own, and Copy text, because a hold replaces text selection.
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
}: {
  message: Message;
  canPost: boolean;
  touch: boolean;
  onThread?: (id: string) => void;
  onReactions: () => void;
  onLink: () => void;
  onEdit: () => void;
  onDelete: () => void;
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
    touch &&
      live && {
        label: "Copy text",
        icon: ClipboardCopy,
        onSelect: () => copy(message.body, "Text copied", "Couldn't copy text"),
      },
    !!message.reactions.length && { label: "View reactions", icon: Smile, onSelect: onReactions },
    canPost && live && { label: "Link records", icon: Link2, onSelect: onLink },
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
