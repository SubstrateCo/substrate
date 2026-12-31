import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { useEditMessageDraft } from "./use-edit-message-draft";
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
import { Tag } from "@/components/feedback/badges/tag";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { CallMessage } from "@/components/meetings/conversation/call-message";
import {
  ComposerDraftReferences,
  ComposerDrafts,
} from "@/components/messaging/composer/composer-draft-context";
import { Composer } from "@/components/messaging/composer/composer-view";
import { MessageAttachments } from "@/components/messaging/messages/attachments/message-attachments";
import { messageAuthor } from "@/components/messaging/messages/message-author";
import { DeletedMessageBody } from "@/components/messaging/messages/message-loading";
import { MessageRowLayout } from "@/components/messaging/messages/message-row-layout";
import { ReactionPeopleDialog } from "@/components/messaging/messages/reactions/message-reaction";
import { PersonCardTarget } from "@/components/messaging/people/person-card";
import {
  PersonCardContext,
  useHasPersonCard,
} from "@/components/messaging/people/person-card-context";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { LinkMessageWork } from "@/components/records/links/link-message-work";
import { ReferencedMessageBody } from "@/components/references/referenced-message-body";
import type { MessageContextState } from "@/components/references/use-message-references";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCoarsePointer } from "@/hooks/media/use-media-query";
import type { ActorIdentity } from "@/lib/actors/identity";
import { useMessageMutations } from "@/queries/messaging/messages/mutations";
import { useToggleReaction } from "@/queries/messaging/messages/reactions";
import { cn } from "cn";
import { CircleCheck } from "lucide-react";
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
  const highlighted = highlightTarget && !threadRoot;
  const linkedTarget = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (highlighted) linkedTarget.current?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);

  const author = messageAuthor(message);
  const interactive = !readOnly && !message.deletedAt && !message.settledAt;
  const content = { message, context, onThread, unreadReplies, interactive };
  const controls = useMessageControls({ ...content, canPost: canPost && !readOnly, canMoveThread });

  return (
    <div
      ref={linkedTarget}
      tabIndex={highlighted ? -1 : undefined}
      aria-label={highlighted ? "Linked message" : undefined}
    >
      <PersonCardContext value={message.conversationId}>
        <MessageRowLayout
          author={rowAuthor(message, author, grouped && !highlighted)}
          highlighted={highlighted || activeThread || controls.editing}
          arriving={arriving}
          onOpenActions={controls.onOpenActions}
          actionsOpen={controls.sheetOpen}
          toolbar={controls.toolbar}
        >
          {controls.editing ? (
            <EditMessageComposer
              message={message}
              context={context}
              onClose={controls.closeEditor}
            />
          ) : (
            <MessageContent
              {...content}
              author={author}
              onReopen={controls.onReopen}
              pending={controls.pending}
            />
          )}
          {controls.extras}
        </MessageRowLayout>
        {/* The thread pane shows the root's work below the root, where its replies appear. */}
        {!threadRoot && (
          <AgentWorkSlot messageId={message.id} fromAgent={message.authorType === "agent"} />
        )}
      </PersonCardContext>
    </div>
  );
}

type MessageContentProps = {
  message: Message;
  context: MessageContextState;
  interactive: boolean;
  onThread?: (id: string) => void;
  unreadReplies?: number;
};

type MessageControls = MessageContentProps & { canPost: boolean; canMoveThread: boolean };

function useMessageControls(props: MessageControls) {
  const { message, interactive, onThread, unreadReplies, canPost, canMoveThread } = props;
  const { organizationId } = useWorkspaceScope();
  const [editing, setEditing] = useState(false);
  const canPostHere = interactive && canPost;
  const { remove, settle } = useMessageMutations(
    organizationId,
    message.conversationId,
    message.id,
  );
  const toggleSettled = () => {
    const failure = message.settledAt
      ? "The thread couldn’t be reopened. Try again."
      : "The thread couldn’t be settled. Try again.";
    settle.mutate(!message.settledAt, {
      onError: (error) => toast.error(actionErrorMessage(error, failure)),
    });
  };

  const reaction = useToggleReaction(organizationId, message.conversationId, message.id);
  const inEditor = canPostHere && editing;
  const showToolbar = interactive && !inEditor;
  const { actionsTrigger, touch, sheetOpen, setSheetOpen, onOpenActions, dialog, launch } =
    useActionFocus(showToolbar);
  const actions = useMessageActions({
    message,
    canPost: canPostHere,
    touch,
    onThread: interactive ? onThread : undefined,
    onReactions: () => launch({ kind: "reactions", emoji: "" }),
    onLink: () => launch({ kind: "link" }),
    onEdit: () => setEditing(true),
    onDelete: () => {
      remove.reset();
      launch({ kind: "delete" });
    },
    onSettle: toggleSettled,
    onMove: canMoveThread ? () => launch({ kind: "move" }) : undefined,
  });

  const onReact = canPostHere ? (emoji: string) => reaction.mutate(emoji) : undefined;

  const reactions = { message, onReact, pending: reaction.isPending };
  const closeEditor = () => {
    flushSync(() => setEditing(false));
    actionsTrigger.current?.focus();
  };
  return {
    editing: inEditor,
    closeEditor,
    onReopen: canPost ? toggleSettled : undefined,
    pending: settle.isPending,
    sheetOpen,
    onOpenActions,
    toolbar: showToolbar && (
      <MessageToolbar
        {...reactions}
        onThread={onThread}
        actions={<MessageActionsMenu actions={actions} trigger={actionsTrigger} />}
      />
    ),
    extras: interactive && (
      <>
        <MessageReactions
          {...reactions}
          onThread={message.meeting ? undefined : onThread}
          unreadReplies={unreadReplies}
          onViewAll={(emoji, trigger) => dialog.open({ kind: "reactions", emoji }, trigger)}
        />
        {touch && (
          <MessageActionSheet
            {...reactions}
            open={sheetOpen}
            onOpenChange={setSheetOpen}
            actions={actions}
          />
        )}
        {messageDialog(dialog, props, remove)}
      </>
    ),
  };
}

function useActionFocus(showToolbar: boolean) {
  const actionsTrigger = useRef<HTMLButtonElement>(null);
  const dialog = useStateDialog<MessageDialog>(actionsTrigger);
  const touch = useCoarsePointer();
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetOpener = useRef<Element | null>(null);
  const openSheet = () => {
    const active = document.activeElement;
    sheetOpener.current = active === document.body ? null : active;
    setSheetOpen(true);
  };
  return {
    actionsTrigger,
    touch,
    sheetOpen,
    setSheetOpen,
    dialog,
    onOpenActions: touch && showToolbar ? openSheet : undefined,
    launch: (next: MessageDialog) =>
      dialog.open(next, touch ? sheetOpener.current : actionsTrigger.current),
  };
}

function MessageContent({
  message,
  context,
  author,
  interactive,
  onThread,
  unreadReplies,
  onReopen,
  pending,
}: MessageContentProps & { author: ActorIdentity; onReopen?: () => void; pending: boolean }) {
  const { organizationId } = useWorkspaceScope();
  if (message.deletedAt) return <DeletedMessageBody />;
  const attachmentTarget = (attachmentId: string) => ({
    organizationId,
    conversationId: message.conversationId,
    messageId: message.id,
    attachmentId,
  });

  return (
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
          {onReopen && (
            <Button type="button" variant="link" size="xs" disabled={pending} onClick={onReopen}>
              Reopen
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function rowAuthor(message: Message, author: ActorIdentity, grouped: boolean) {
  if (grouped && !message.meeting) return { continued: `${author.name}, continued` };
  const agent = message.authorType === "agent";
  return {
    avatar: (
      <span className="relative mt-0.5 h-fit shrink-0">
        {agent ? (
          <>
            <AgentWorkMood messageId={message.id}>
              {(mood) => <ActorAvatar actor={author} size="lg" mood={mood ?? undefined} />}
            </AgentWorkMood>
            <AgentWorkBadge messageId={message.id} />
          </>
        ) : (
          <ActorAvatar actor={author} size="lg" />
        )}
      </span>
    ),
    byline: (
      <MessageByline
        message={message}
        author={author}
        status={agent ? <AgentWorkStatus messageId={message.id} /> : undefined}
      />
    ),
  };
}

function messageDialog(
  { value: dialog, close, restoreFocus }: ReturnType<typeof useStateDialog<MessageDialog>>,
  { message, context, canPost, canMoveThread }: MessageControls,
  remove: ReturnType<typeof useMessageMutations>["remove"],
) {
  if (!dialog) return null;
  if (dialog.kind === "reactions")
    return (
      <ReactionPeopleDialog
        message={message}
        initialEmoji={dialog.emoji}
        onClose={close}
        restoreFocus={restoreFocus}
      />
    );
  if (!canPost) return null;
  const focus = { onClose: close, onRestoreFocus: restoreFocus };
  if (dialog.kind === "delete")
    return (
      <ConfirmDialog
        destructive
        title="Delete message?"
        description="The text, files, and thread replies will be removed. Thread links and linked work will remain with deleted message placeholders."
        confirmLabel="Delete message"
        pending={remove.isPending}
        error={remove.error}
        errorDescription="Your message couldn’t be deleted. Try again."
        onConfirm={() => remove.mutate(undefined, { onSuccess: close })}
        {...focus}
      />
    );
  if (dialog.kind === "link")
    return (
      <LinkMessageWork
        messageId={message.id}
        linkedIds={context.data?.links.map((link) => link.entityId) ?? []}
        {...focus}
      />
    );
  return canMoveThread ? <MoveThreadDialog message={message} {...focus} /> : null;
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
  const { drafts, references } = useEditMessageDraft(message.body, context);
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
