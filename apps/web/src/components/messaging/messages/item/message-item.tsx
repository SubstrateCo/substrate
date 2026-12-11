import { useSearch } from "@tanstack/react-router";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { LinkMessageWork } from "../../../context/links/link-message-work";
import { ReferencedMessageBody } from "../../../context/references/referenced-message-body";
import {
  useMessageReferences,
  type MessageContextState,
} from "../../../context/references/use-message-references";
import { useMessageActions } from "./message-actions";
import {
  MessageActionSheet,
  MessageActionsMenu,
  MessageReactions,
  MessageRepliesLink,
  MessageToolbar,
} from "./message-interactions";
import { MoveThreadDialog } from "./move-thread-dialog";
import { messageAttachmentUrl, messageAttachmentPreviewUrl } from "@/api/files/attachments";
import type { Message } from "@/api/messaging/requests";
import {
  AgentWorkBadge,
  AgentWorkMood,
  AgentWorkSlot,
  AgentWorkStatus,
} from "@/components/agent-work/conversation/agent-work-slot";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { emphasisVariants } from "@/components/layout/emphasis";
import { CallMessage } from "@/components/meetings/conversation/call-message";
import {
  ComposerDraftReferences,
  ComposerDrafts,
} from "@/components/messaging/composer/composer-draft-context";
import { Composer } from "@/components/messaging/composer/composer-view";
import { MessageAttachments } from "@/components/messaging/messages/attachments/message-attachments";
import { messageAuthor } from "@/components/messaging/messages/message-author";
import { DeletedMessageBody } from "@/components/messaging/messages/message-placeholders";
import { MessageRowLayout } from "@/components/messaging/messages/message-row-layout";
import { ReactionPeopleDialog } from "@/components/messaging/messages/reactions/message-reaction";
import {
  PersonCardProvider,
  PersonCardTarget,
  PersonHoverCard,
} from "@/components/messaging/people/person-card";
import { useHasPersonCard } from "@/components/messaging/people/person-card-context";
import type { WorkspaceReference } from "@/components/messaging/references/entity-reference";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { ActorIdentity } from "@/lib/actors/identity";
import { useMessageMutations } from "@/queries/messaging/messages/mutations";
import { useToggleReaction } from "@/queries/messaging/messages/reactions";
import { cn } from "cn";
import { CircleCheck, Ellipsis } from "lucide-react";
import { toast } from "sonner";

type MessageDialog =
  | { kind: "link" }
  | { kind: "delete" }
  | { kind: "move" }
  | { kind: "reactions"; emoji: string };

export function MessageItem({
  message,
  grouped = false,
  arriving = false,
  threadRoot = false,
  activeThread = false,
  onThread,
  unreadReplies,
  context,
  canPost = true,
  canMoveThread = false,
  readOnly = false,
}: {
  message: Message;
  grouped?: boolean;
  arriving?: boolean;
  threadRoot?: boolean;
  activeThread?: boolean;
  onThread?: (id: string) => void;
  unreadReplies?: number;
  context: MessageContextState;
  canPost?: boolean;
  /** The conversation is a channel whose threads can move to another channel. */
  canMoveThread?: boolean;
  readOnly?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const linked = useSearch({
    strict: false,
    select: (search) =>
      search.messageId === message.id && (search.messageView === "auto" || !!message.threadId),
  });
  const highlighted = linked && !threadRoot;
  const linkedTarget = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) linkedTarget.current?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);
  const [editing, setEditing] = useState(false);
  const interactive = !readOnly && !message.deletedAt && !message.settledAt;
  const { remove, settle } = useMessageMutations(
    organizationId,
    message.conversationId,
    message.id,
  );
  const toggleSettled = () =>
    settle.mutate(!message.settledAt, {
      onError: (error) =>
        toast.error(
          actionErrorMessage(
            error,
            message.settledAt
              ? "The thread couldn’t be reopened. Try again."
              : "The thread couldn’t be settled. Try again.",
          ),
        ),
    });
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  const {
    value: dialog,
    open,
    close,
    restoreFocus,
  } = useStateDialog<MessageDialog>(actionsTrigger);
  const reaction = useToggleReaction(organizationId, message.conversationId, message.id);
  const touch = useMediaQuery("(pointer: coarse)");
  const [sheetOpen, setSheetOpen] = useState(false);
  // The sheet's opener: the touch actions button, or nothing after a hold. Dialogs opened from
  // the sheet return focus there, and fall back to the toolbar's actions button.
  const sheetOpener = useRef<Element | null>(null);
  const launcher = () => (touch ? sheetOpener.current : actionsTrigger.current);
  const actions = useMessageActions({
    message,
    canPost: canPost && interactive,
    touch,
    onThread: interactive ? onThread : undefined,
    onReactions: () => open({ kind: "reactions", emoji: "" }, launcher()),
    onLink: () => open({ kind: "link" }, launcher()),
    onEdit: () => setEditing(true),
    onDelete: () => {
      remove.reset();
      open({ kind: "delete" }, launcher());
    },
    onSettle: toggleSettled,
    onMove: canMoveThread ? () => open({ kind: "move" }, launcher()) : undefined,
  });
  const react = (emoji: string) =>
    reaction.mutate(emoji, {
      onError: (error) =>
        toast.error(
          actionErrorMessage(error, "Your reaction couldn’t be saved. Try selecting it again."),
        ),
    });
  const onReact = canPost && interactive ? react : undefined;
  const author = messageAuthor(message);
  const inEditor = interactive && canPost && editing;
  const onOpenActions =
    touch && interactive
      ? () => {
          const active = document.activeElement;
          sheetOpener.current = active === document.body ? null : active;
          setSheetOpen(true);
        }
      : undefined;
  const attachmentScope = {
    organizationId,
    conversationId: message.conversationId,
    messageId: message.id,
  };
  let content: ReactNode;
  if (message.deletedAt) content = <DeletedMessageBody />;
  else if (inEditor)
    content = (
      <EditMessageComposer
        message={message}
        context={context}
        onClose={() => {
          flushSync(() => setEditing(false));
          actionsTrigger.current?.focus();
        }}
      />
    );
  else
    content = (
      <>
        {message.meeting ? (
          <CallMessage
            message={{ ...message, meeting: message.meeting }}
            replies={
              interactive &&
              onThread && (
                <MessageRepliesLink
                  message={message}
                  onThread={onThread}
                  unreadReplies={unreadReplies}
                />
              )
            }
          />
        ) : (
          <ReferencedMessageBody context={context} body={message.body} />
        )}
        <MessageAttachments
          sender={{ actor: author, createdAt: message.createdAt }}
          attachments={message.attachments}
          previewHref={(attachment) =>
            messageAttachmentPreviewUrl({ ...attachmentScope, attachmentId: attachment.id })
          }
          href={(attachment) =>
            messageAttachmentUrl({ ...attachmentScope, attachmentId: attachment.id })
          }
        />
        {!!message.editedAt && <span className="text-xs text-muted-foreground">Edited</span>}
        {message.settledAt && (
          <SettledNotice
            settledAt={message.settledAt}
            settledByName={message.settledByName}
            onReopen={canPost && !readOnly ? toggleSettled : undefined}
            onViewThread={onThread ? () => onThread(message.id) : undefined}
            pending={settle.isPending}
          />
        )}
      </>
    );
  return (
    <div
      ref={linkedTarget}
      tabIndex={highlighted ? -1 : undefined}
      aria-label={highlighted ? "Linked message" : undefined}
    >
      <PersonCardProvider
        render={(actorId, name, trigger) => (
          <PersonHoverCard conversationId={message.conversationId} actorId={actorId} name={name}>
            {trigger}
          </PersonHoverCard>
        )}
      >
        <MessageRowLayout
          author={
            grouped && !highlighted && !message.meeting
              ? { continued: `${author.name}, continued` }
              : {
                  avatar: (
                    <span className="relative mt-0.5 h-fit shrink-0">
                      <AgentWorkMood messageId={message.id}>
                        {(mood) => (
                          <ActorAvatar actor={author} size="lg" mood={mood ?? undefined} />
                        )}
                      </AgentWorkMood>
                      <AgentWorkBadge messageId={message.id} />
                    </span>
                  ),
                  byline: (
                    <MessageByline
                      message={message}
                      author={author}
                      status={
                        message.authorType === "agent" ? (
                          <AgentWorkStatus messageId={message.id} />
                        ) : undefined
                      }
                    />
                  ),
                }
          }
          highlighted={highlighted || activeThread || inEditor}
          arriving={arriving}
          onLongPress={inEditor ? undefined : onOpenActions}
          actionsOpen={sheetOpen}
          touchActions={
            interactive &&
            !inEditor &&
            touch && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                // A hold opens the actions, so the button shows only for keyboard focus. Screen
                // readers still reach it: the toolbar is hidden on touch.
                className="size-11 not-focus-visible:sr-only"
                aria-label="Open message actions"
                aria-haspopup="dialog"
                onClick={onOpenActions}
              >
                <Ellipsis aria-hidden="true" />
              </Button>
            )
          }
          toolbar={
            interactive &&
            !inEditor && (
              <MessageToolbar
                message={message}
                onReact={onReact}
                pending={reaction.isPending}
                onThread={onThread}
                actions={<MessageActionsMenu actions={actions} trigger={actionsTrigger} />}
              />
            )
          }
        >
          {content}
          {interactive && (
            <MessageReactions
              message={message}
              onReact={onReact}
              pending={reaction.isPending}
              // A call shows its replies on the call line.
              onThread={message.meeting ? undefined : onThread}
              unreadReplies={unreadReplies}
              onViewAll={(emoji, trigger) => open({ kind: "reactions", emoji }, trigger)}
            />
          )}
          {touch && interactive && (
            <MessageActionSheet
              open={sheetOpen}
              onOpenChange={setSheetOpen}
              message={message}
              onReact={onReact}
              pending={reaction.isPending}
              actions={actions}
            />
          )}
          {interactive && canPost && dialog?.kind === "delete" && (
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
          {interactive && canPost && dialog?.kind === "link" && (
            <LinkMessageWork
              messageId={message.id}
              linkedIds={context.data?.links.map((link) => link.entityId) ?? []}
              onClose={close}
              onRestoreFocus={restoreFocus}
            />
          )}
          {interactive && canPost && canMoveThread && dialog?.kind === "move" && (
            <MoveThreadDialog message={message} onClose={close} onRestoreFocus={restoreFocus} />
          )}
          {interactive && dialog?.kind === "reactions" && (
            <ReactionPeopleDialog
              message={message}
              initialEmoji={dialog.emoji}
              onClose={close}
              restoreFocus={restoreFocus}
            />
          )}
        </MessageRowLayout>
        {/* The thread pane shows the root's work below the root, where its replies appear. */}
        {!threadRoot && (
          <AgentWorkSlot messageId={message.id} fromAgent={message.authorType === "agent"} />
        )}
      </PersonCardProvider>
    </div>
  );
}

function MessageByline({
  message,
  author,
  status,
}: {
  message: Message;
  author: ActorIdentity;
  status?: ReactNode;
}) {
  const hasPersonCard = useHasPersonCard();
  const { name } = author;
  return (
    <>
      <PersonCardTarget actorId={message.authorActorEntityId} name={name}>
        <span
          className={cn(
            "text-sm wrap-anywhere",
            emphasisVariants({ reason: "author" }),
            hasPersonCard && "rounded-sm underline-offset-2 hover:underline",
          )}
        >
          {name}
        </span>
      </PersonCardTarget>
      <Timestamp
        value={message.createdAt}
        format="time"
        className="shrink-0 text-xs text-muted-foreground"
      />
      {message.authorExternal && <Tag>External</Tag>}
      {status && <span className="flex min-w-max flex-1 self-center">{status}</span>}
    </>
  );
}

function SettledNotice({
  settledAt,
  settledByName,
  onReopen,
  onViewThread,
  pending,
}: {
  settledAt: string | Date;
  settledByName: string | null;
  onReopen?: () => void;
  onViewThread?: () => void;
  pending: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <CircleCheck aria-hidden="true" className="size-3.5" />
      <span>{settledByName ? `Settled by ${settledByName}` : "Settled"}</span>
      <Timestamp value={settledAt} className="text-xs" />
      {onViewThread && (
        <Button type="button" variant="link" size="xs" onClick={onViewThread}>
          View thread
        </Button>
      )}
      {onReopen && (
        <Button type="button" variant="link" size="xs" disabled={pending} onClick={onReopen}>
          Reopen
        </Button>
      )}
    </div>
  );
}

const draftKey = "edit";

function EditMessageComposer({
  message,
  context,
  onClose,
}: {
  message: Message;
  context: MessageContextState;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const [body, setBody] = useState(message.body);
  const existing = useMessageReferences(context);
  const [references] = useState(
    () => new Map<string, WorkspaceReference[]>([[draftKey, existing]]),
  );
  const { edit } = useMessageMutations(organizationId, message.conversationId, message.id);
  const cancel = () => {
    if (!edit.isPending) onClose();
  };
  return (
    <ComposerDrafts
      value={{
        get: () => body,
        set: (_key, value) => setBody(value),
        clear: () => {},
        // The body is this component's state: a change gives a new context value, which renders
        // the composer, so it needs no subscription.
        subscribe: () => () => {},
      }}
    >
      <ComposerDraftReferences value={references}>
        <Composer
          className="px-0 pt-1 pb-1"
          draftKey={draftKey}
          label="Edit message"
          autoFocus
          hasAttachments={message.attachments.length > 0}
          submitLabel="Save"
          errorDescription="Your message couldn’t be updated. Try again."
          submitDisabled={body.trim() === message.body}
          pending={edit.isPending}
          error={edit.error}
          onCancel={cancel}
          secondaryAction={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={edit.isPending}
              onClick={cancel}
            >
              Cancel
            </Button>
          }
          conversationId={message.conversationId}
          onSend={(next) => edit.mutate(next, { onSuccess: onClose })}
        />
      </ComposerDraftReferences>
    </ComposerDrafts>
  );
}
