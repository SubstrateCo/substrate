import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { useMessageActions } from "./message-actions";
import {
  MessageActionSheet,
  MessageActionsMenu,
  MessageReactions,
  MessageRepliesLink,
  MessageToolbar,
} from "./message-interactions";
import { MoveThreadDialog } from "./move-thread-dialog";
import {
  getMessageAttachmentTextPreview,
  messageAttachmentPlaybackUrl,
  messageAttachmentPreviewUrl,
  messageAttachmentUrl,
} from "@/api/files/attachments";
import type { Message } from "@/api/messaging/requests";
import {
  AgentWorkBadge,
  AgentWorkMood,
  AgentWorkSlot,
  AgentWorkStatus,
} from "@/components/agent-work/conversation/agent-work-slot";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { CallMessage } from "@/components/meetings/conversation/call-message";
import {
  ComposerDraftReferences,
  ComposerDrafts,
} from "@/components/messaging/composer/composer-draft-context";
import { Composer } from "@/components/messaging/composer/composer-view";
import { createDraftStore } from "@/components/messaging/composer/draft-store";
import { MessageAttachments } from "@/components/messaging/messages/attachments/message-attachments";
import { messageAuthor } from "@/components/messaging/messages/message-author";
import { DeletedMessageBody } from "@/components/messaging/messages/message-loading";
import { MessageRowLayout } from "@/components/messaging/messages/message-row-layout";
import { ReactionPeopleDialog } from "@/components/messaging/messages/reactions/message-reaction";
import {
  PersonCardProvider,
  PersonCardTarget,
  PersonHoverCard,
} from "@/components/messaging/people/person-card";
import { useHasPersonCard } from "@/components/messaging/people/person-card-context";
import { ReplyTarget } from "@/components/messaging/threads/reply-target";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { LinkMessageWork } from "@/components/records/links/link-message-work";
import { ReferencedMessageBody } from "@/components/references/referenced-message-body";
import {
  useMessageReferences,
  type MessageContextState,
} from "@/components/references/use-message-references";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCoarsePointer } from "@/hooks/media/use-media-query";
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
  highlighted: highlightTarget = false,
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
  highlighted?: boolean;
  onThread?: (id: string) => void;
  unreadReplies?: number;
  context: MessageContextState;
  canPost?: boolean;
  canMoveThread?: boolean;
  readOnly?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const highlighted = highlightTarget && !threadRoot;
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
  const touch = useCoarsePointer();
  const reply = useContext(ReplyTarget) ?? onThread;
  const [sheetOpen, setSheetOpen] = useState(false);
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

  const onReact = canPost && interactive ? (emoji: string) => reaction.mutate(emoji) : undefined;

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

  const attachmentTarget = (attachmentId: string) => ({
    organizationId,
    conversationId: message.conversationId,
    messageId: message.id,
    attachmentId,
  });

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
          audioTarget={(a) => attachmentTarget(a.id)}
          loadTextPreview={(a, signal) =>
            getMessageAttachmentTextPreview(attachmentTarget(a.id), signal)
          }
          previewHref={(a) => messageAttachmentPreviewUrl(attachmentTarget(a.id))}
          href={(a) => messageAttachmentUrl(attachmentTarget(a.id))}
          playbackHref={(a) => messageAttachmentPlaybackUrl(attachmentTarget(a.id))}
        />
        {!!message.editedAt && <span className="text-xs text-muted-foreground">Edited</span>}
        {message.settledAt && (
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <CircleCheck aria-hidden="true" className="size-3.5" />
            <span>{message.settledByName ? `Settled by ${message.settledByName}` : "Settled"}</span>
            <Timestamp value={message.settledAt} className="text-xs" />
            {onThread && (
              <Button type="button" variant="link" size="xs" onClick={() => onThread(message.id)}>
                View thread
              </Button>
            )}
            {canPost && !readOnly && (
              <Button
                type="button"
                variant="link"
                size="xs"
                disabled={settle.isPending}
                onClick={toggleSettled}
              >
                Reopen
              </Button>
            )}
          </div>
        )}
      </>
    );

  const canMutateDialog = interactive && canPost;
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
          onReply={
            interactive && canPost && !inEditor && reply ? () => reply(message.id) : undefined
          }
          actionsOpen={sheetOpen}
          touchActions={
            interactive &&
            !inEditor &&
            touch && (
              <IconAction
                type="button"
                variant="ghost"
                size="icon-touch"
                focusOnly
                label="Open message actions"
                aria-haspopup="dialog"
                onClick={onOpenActions}
              >
                <Ellipsis aria-hidden="true" />
              </IconAction>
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
          {canMutateDialog && dialog?.kind === "delete" && (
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
          {canMutateDialog && dialog?.kind === "link" && (
            <LinkMessageWork
              messageId={message.id}
              linkedIds={context.data?.links.map((link) => link.entityId) ?? []}
              onClose={close}
              onRestoreFocus={restoreFocus}
            />
          )}
          {canMutateDialog && canMoveThread && dialog?.kind === "move" && (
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
  const identity = (
    <>
      <span
        className={cn(
          "contents",
          status &&
            "max-md:pointer-coarse:grid max-md:pointer-coarse:max-w-2/5 max-md:pointer-coarse:min-w-0 max-md:pointer-coarse:grid-cols-1",
        )}
      >
        <PersonCardTarget actorId={message.authorActorEntityId} name={author.name}>
          <span
            className={cn(
              "text-sm font-semibold wrap-anywhere",
              status && "max-md:pointer-coarse:block max-md:pointer-coarse:truncate",
              hasPersonCard && "rounded-sm underline-offset-2 hover:underline",
            )}
          >
            {author.name}
          </span>
        </PersonCardTarget>
      </span>
      {author.kind === "agent" && author.provider && (
        // A box without text sits on the baseline; centre it so the line keeps its height.
        <span className="flex self-center">
          <ProviderMark provider={author.provider} size="xs" label />
        </span>
      )}
      <Timestamp
        value={message.createdAt}
        format="time"
        className="shrink-0 text-xs text-muted-foreground"
      />
      {message.authorExternal && <Tag>External</Tag>}
    </>
  );
  if (!status) return identity;
  return (
    <div className="contents max-md:pointer-coarse:-mt-2 max-md:pointer-coarse:flex max-md:pointer-coarse:h-9 max-md:pointer-coarse:w-full max-md:pointer-coarse:min-w-0 max-md:pointer-coarse:items-center max-md:pointer-coarse:gap-2">
      {identity}
      <span className="flex min-w-max flex-1 self-center max-md:pointer-coarse:min-w-0">
        {status}
      </span>
    </div>
  );
}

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
  const existing = useMessageReferences(context);
  const [drafts] = useState(() => {
    const store = createDraftStore();
    store.set("edit", message.body);
    return store;
  });
  const [references] = useState(() => new Map([["edit", existing]]));
  const { edit } = useMessageMutations(organizationId, message.conversationId, message.id);
  return (
    <ComposerDrafts value={drafts}>
      <ComposerDraftReferences value={references}>
        <Composer
          draftKey="edit"
          label="Edit message"
          edit={{ original: message.body, onCancel: onClose }}
          hasAttachments={message.attachments.length > 0}
          pending={edit.isPending}
          error={edit.error}
          conversationId={message.conversationId}
          onSend={(next) => edit.mutate(next, { onSuccess: onClose })}
        />
      </ComposerDraftReferences>
    </ComposerDrafts>
  );
}
