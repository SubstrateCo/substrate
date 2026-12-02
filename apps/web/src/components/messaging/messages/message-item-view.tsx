import type { Mood } from "@substrate/agent-avatars/config";
import type { PresenceState } from "@substrate/contracts/presence";

import type { ReactNode } from "react";

import { MessageMarkdown } from "../markdown/message-markdown";
import type { Message } from "../types";
import { Tag } from "@/components/feedback/tag";
import { emphasisVariants } from "@/components/layout/emphasis";
import { messageAuthor } from "@/components/messaging/messages/message-author";
import {
  MessageReactions,
  MessageToolbar,
} from "@/components/messaging/messages/message-interactions";
import { DeletedMessageBody } from "@/components/messaging/messages/message-placeholders";
import { MessageRowLayout } from "@/components/messaging/messages/message-row-layout";
import { useHasPersonCard } from "@/components/messaging/people/person-card-context";
import { PersonCardTarget } from "@/components/messaging/people/person-card-slot";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import type { ActorIdentity } from "@/lib/actors/identity";
import { cn } from "cn";
import { Ellipsis } from "lucide-react";

export function MessageItem({
  message,
  grouped = false,
  highlighted = false,
  arriving = false,
  onReact,
  pending = false,
  onThread,
  unreadReplies,
  body,
  editor,
  actions,
  authorMood,
  authorPresence,
  avatarBadge,
  status,
  renderReaction,
  onOpenActions,
  actionsOpen = false,
  children,
}: {
  /** Opens the touch actions sheet, from a hold or the touch-only actions button. */
  onOpenActions?: () => void;
  actionsOpen?: boolean;
  authorMood?: Mood;
  authorPresence?: PresenceState | "unknown";
  editor?: ReactNode;
  message: Message;
  grouped?: boolean;
  highlighted?: boolean;
  arriving?: boolean;
  avatarBadge?: ReactNode;
  status?: ReactNode;
  onReact?: (emoji: string) => void;
  pending?: boolean;
  onThread?: (id: string) => void;
  unreadReplies?: number;
  body?: ReactNode;
  actions?: ReactNode;
  renderReaction?: (reaction: Message["reactions"][number]) => ReactNode;
  children?: ReactNode;
}) {
  const author = messageAuthor(message);
  const content = messageContent(message, editor, body);
  const editing = content.kind === "editing";
  return (
    <MessageRowLayout
      author={
        grouped
          ? { continued: `${author.name}, continued` }
          : {
              avatar: (
                <span className="relative mt-0.5 h-fit shrink-0">
                  <ActorAvatar
                    actor={author}
                    size="lg"
                    mood={authorMood}
                    presence={authorPresence}
                  />
                  {avatarBadge}
                </span>
              ),
              byline: <MessageByline message={message} author={author} status={status} />,
            }
      }
      highlighted={highlighted || editing}
      arriving={arriving}
      onLongPress={editing ? undefined : onOpenActions}
      actionsOpen={actionsOpen}
      touchActions={
        !editing &&
        onOpenActions && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label="Open message actions"
            aria-haspopup="dialog"
            onClick={onOpenActions}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        )
      }
      toolbar={
        !editing && (
          <MessageToolbar
            message={message}
            onReact={onReact}
            pending={pending}
            onThread={onThread}
            actions={actions}
          />
        )
      }
    >
      <MessageBody content={content} />
      <MessageReactions
        message={message}
        onReact={onReact}
        pending={pending}
        onThread={onThread}
        unreadReplies={unreadReplies}
        renderReaction={renderReaction}
      />
      {children}
    </MessageRowLayout>
  );
}

type MessageContent =
  | { kind: "deleted" }
  | { kind: "editing"; editor: ReactNode }
  | { kind: "posted"; body: ReactNode; edited: boolean };

function messageContent(message: Message, editor: ReactNode, body: ReactNode): MessageContent {
  if (message.deletedAt) return { kind: "deleted" };
  if (editor) return { kind: "editing", editor };
  return {
    kind: "posted",
    body: body ?? <MessageMarkdown body={message.body} />,
    edited: !!message.editedAt,
  };
}

function MessageBody({ content }: { content: MessageContent }) {
  if (content.kind === "deleted") return <DeletedMessageBody />;
  if (content.kind === "editing") return content.editor;
  return (
    <>
      {content.body}
      {content.edited && <span className="text-xs text-muted-foreground">Edited</span>}
    </>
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
      <ActorKindTag actor={author} />
      {message.authorExternal && <Tag>External</Tag>}
      {status && (
        <span className="flex min-w-0 flex-1 basis-full self-center sm:basis-auto">{status}</span>
      )}
    </>
  );
}
