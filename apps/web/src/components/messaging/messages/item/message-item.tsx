import type { PresenceState } from "@substrate/contracts/presence";

import { useSearch } from "@tanstack/react-router";

import { Fragment, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { LinkMessageWork } from "../../../context/links/link-message-work";
import type { MessageContextState } from "../../../context/references/message-context";
import { ReferencedMessageBody } from "../../../context/references/referenced-message-body";
import { EditMessageComposer } from "./edit-message-composer";
import { MessageActionSheet } from "./message-action-sheet";
import { useMessageActions, type MessageAction } from "./message-actions";
import { messageAttachmentUrl, messageAttachmentPreviewUrl } from "@/api/files/attachments";
import type { Message } from "@/api/messaging/requests";
import { useAgentWorkMood } from "@/components/agent-work/conversation/agent-work-context";
import {
  AgentWorkBadge,
  AgentWorkSlot,
  AgentWorkStatus,
} from "@/components/agent-work/conversation/agent-work-slot";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { CallMessage } from "@/components/meetings/conversation/call-message";
import { MessageAttachments } from "@/components/messaging/messages/attachments/message-attachments";
import { LinkedMessage } from "@/components/messaging/messages/item/linked-message";
import { messageAuthor } from "@/components/messaging/messages/message-author";
import { MessageItem as MessageItemView } from "@/components/messaging/messages/item/message-item-view";
import { MessageReaction } from "@/components/messaging/messages/reactions/message-reaction";
import { ReactionPeopleDialog } from "@/components/messaging/messages/reactions/reaction-people-dialog";
import { PersonCardProvider } from "@/components/messaging/people/person-card-slot";
import { PersonHoverCard } from "@/components/messaging/people/person-hover-card";
import { useArrivedLive } from "@/components/motion/use-arrived-live";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useMessageMutations } from "@/queries/messaging/messages/mutations";
import { useToggleReaction } from "@/queries/messaging/messages/reactions";
import { Ellipsis } from "lucide-react";
import { toast } from "sonner";

type MessageDialog = { kind: "link" } | { kind: "delete" } | { kind: "reactions"; emoji: string };

export function MessageItem({
  message,
  authorPresence,
  grouped = false,
  threadRoot = false,
  onThread,
  unreadReplies,
  context,
  canPost = true,
}: {
  message: Message;
  authorPresence?: PresenceState | "unknown";
  grouped?: boolean;
  threadRoot?: boolean;
  onThread?: (id: string) => void;
  unreadReplies?: number;
  context: MessageContextState;
  canPost?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const linked = useSearch({ strict: false, select: (search) => search.messageId === message.id });
  const highlighted = linked && !threadRoot && !!message.threadId;
  const [editing, setEditing] = useState(false);
  const { remove } = useMessageMutations(organizationId, message.conversationId, message.id);
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  const {
    value: dialog,
    open,
    close,
    restoreFocus,
  } = useStateDialog<MessageDialog>(actionsTrigger);
  const reaction = useToggleReaction(organizationId, message.conversationId, message.id);
  const workMood = useAgentWorkMood(message.id);
  const arrivedLive = useArrivedLive(message.createdAt);
  const touch = useMediaQuery("(pointer: coarse)");
  const [sheetOpen, setSheetOpen] = useState(false);
  // The sheet's opener: the touch actions button, or nothing after a hold. Dialogs opened from
  // the sheet return focus there, and fall back to the toolbar's actions button.
  const sheetOpener = useRef<Element | null>(null);
  const launcher = () => (touch ? sheetOpener.current : actionsTrigger.current);
  const actions = useMessageActions({
    message,
    canPost,
    touch,
    onThread,
    onReactions: () => open({ kind: "reactions", emoji: "" }, launcher()),
    onLink: () => open({ kind: "link" }, launcher()),
    onEdit: () => setEditing(true),
    onDelete: () => {
      remove.reset();
      open({ kind: "delete" }, launcher());
    },
  });
  const react = (emoji: string) =>
    reaction.mutate(emoji, {
      onError: (error) =>
        toast.error(
          actionErrorMessage(error, "Your reaction couldn’t be saved. Try selecting it again."),
        ),
    });
  return (
    <LinkedMessage highlighted={highlighted}>
      <PersonCardProvider
        render={(actorId, name, trigger) => (
          <PersonHoverCard conversationId={message.conversationId} actorId={actorId} name={name}>
            {trigger}
          </PersonHoverCard>
        )}
      >
        <MessageItemView
          message={message}
          authorPresence={authorPresence}
          renderReaction={(item) => (
            <MessageReaction
              message={message}
              reaction={item}
              onReact={canPost ? react : undefined}
              pending={reaction.isPending}
              onViewAll={(emoji, trigger) => open({ kind: "reactions", emoji }, trigger)}
            />
          )}
          grouped={grouped && !highlighted && !message.meeting}
          highlighted={highlighted}
          arriving={arrivedLive && message.authorType === "agent"}
          editor={
            canPost && editing ? (
              <EditMessageComposer
                message={message}
                context={context}
                onClose={() => {
                  flushSync(() => setEditing(false));
                  actionsTrigger.current?.focus();
                }}
              />
            ) : undefined
          }
          body={
            <>
              {message.meeting ? (
                <CallMessage message={{ ...message, meeting: message.meeting }} />
              ) : (
                <ReferencedMessageBody context={context} body={message.body} />
              )}
              <MessageAttachments
                sender={{ actor: messageAuthor(message), createdAt: message.createdAt }}
                attachments={message.attachments}
                previewHref={(attachment) =>
                  messageAttachmentPreviewUrl({
                    organizationId,
                    conversationId: message.conversationId,
                    messageId: message.id,
                    attachmentId: attachment.id,
                  })
                }
                href={(attachment) =>
                  messageAttachmentUrl({
                    organizationId,
                    conversationId: message.conversationId,
                    messageId: message.id,
                    attachmentId: attachment.id,
                  })
                }
              />
            </>
          }
          actions={<MessageActionsMenu actions={actions} trigger={actionsTrigger} />}
          onOpenActions={
            touch
              ? () => {
                  const active = document.activeElement;
                  sheetOpener.current = active === document.body ? null : active;
                  setSheetOpen(true);
                }
              : undefined
          }
          actionsOpen={sheetOpen}
          authorMood={workMood ?? undefined}
          avatarBadge={<AgentWorkBadge messageId={message.id} />}
          status={
            message.authorType === "agent" ? <AgentWorkStatus messageId={message.id} /> : undefined
          }
          onThread={onThread}
          unreadReplies={unreadReplies}
          onReact={canPost ? react : undefined}
          pending={reaction.isPending}
        >
          {touch && (
            <MessageActionSheet
              open={sheetOpen}
              onOpenChange={setSheetOpen}
              message={message}
              onReact={canPost ? react : undefined}
              pending={reaction.isPending}
              actions={actions}
            />
          )}
          {canPost && dialog?.kind === "delete" && (
            <ConfirmDialog
              destructive
              title="Delete message?"
              description="The text, files, and thread replies will be removed. Thread links and linked work will remain with deleted message placeholders."
              confirmLabel="Delete message"
              pending={remove.isPending}
              error={remove.error}
              errorDescription="Your message couldn’t be deleted. Try again."
              onConfirm={() => remove.mutate(undefined, { onSuccess: close })}
              onClose={close}
              onRestoreFocus={restoreFocus}
            />
          )}
          {canPost && dialog?.kind === "link" && (
            <LinkMessageWork
              messageId={message.id}
              linkedIds={context.data?.links.map((link) => link.entityId) ?? []}
              onClose={close}
              onRestoreFocus={restoreFocus}
            />
          )}
          {dialog?.kind === "reactions" && (
            <ReactionPeopleDialog
              message={message}
              initialEmoji={dialog.emoji}
              onClose={close}
              restoreFocus={restoreFocus}
            />
          )}
        </MessageItemView>
        <AgentWorkSlot messageId={message.id} fromAgent={message.authorType === "agent"} />
      </PersonCardProvider>
    </LinkedMessage>
  );
}

function MessageActionsMenu({
  actions,
  trigger,
}: {
  actions: MessageAction[][];
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  // An afterClose action, such as opening the inline editor, runs once the menu has closed.
  // While the menu is open, its focus trap would pull focus back from the editor.
  const afterClose = useRef<(() => void) | null>(null);
  const groups = actions.filter((group) => group.length);
  return (
    <DropdownMenu>
      <ActionTooltip label="More message actions">
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            size="icon"
            variant="ghost"
            aria-label="More message actions"
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const next = afterClose.current;
          if (!next) return;
          afterClose.current = null;
          event.preventDefault();
          next();
        }}
      >
        {groups.map((group, index) => (
          <Fragment key={group[0]!.label}>
            {index > 0 && <DropdownMenuSeparator />}
            {group.map(({ label, icon: Icon, onSelect, destructive, afterClose: deferred }) => (
              <DropdownMenuItem
                key={label}
                variant={destructive ? "destructive" : "default"}
                onSelect={() => {
                  if (deferred) afterClose.current = onSelect;
                  else onSelect();
                }}
              >
                <Icon aria-hidden="true" /> {label}
              </DropdownMenuItem>
            ))}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
