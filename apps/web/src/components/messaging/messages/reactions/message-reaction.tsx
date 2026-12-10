import { useInfiniteQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import type { Message, Reactor } from "@/api/messaging/requests";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PersonCardTarget } from "@/components/messaging/people/person-card";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity } from "@/lib/actors/identity";
import { messageReactionsOptions } from "@/queries/messaging/messages/reactions";
import { ArrowRight } from "lucide-react";

export function MessageReaction({
  message,
  reaction,
  onReact,
  pending,
  onViewAll,
}: {
  message: Message;
  reaction: Message["reactions"][number];
  onReact?: (emoji: string) => void;
  pending: boolean;
  onViewAll: (emoji: string, trigger: HTMLButtonElement | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { emoji, count, reacted } = reaction;
  return (
    <HoverCard open={open} onOpenChange={setOpen} openDelay={400} closeDelay={200}>
      <HoverCardTrigger asChild>
        <Button
          ref={trigger}
          type="button"
          size="xs"
          variant="reaction"
          aria-label={`${emoji}, ${count} ${count === 1 ? "reaction" : "reactions"}`}
          aria-pressed={onReact ? reacted : undefined}
          disabled={pending}
          onClick={() => (onReact ? onReact(emoji) : onViewAll(emoji, trigger.current))}
        >
          {emoji} {count}
        </Button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="start" collisionPadding={12}>
        {open && (
          <ReactionPreview
            message={message}
            emoji={emoji}
            count={count}
            onViewAll={() => {
              setOpen(false);
              onViewAll(emoji, trigger.current);
            }}
          />
        )}
      </HoverCardContent>
    </HoverCard>
  );
}

function ReactionPreview({
  message,
  emoji,
  count,
  onViewAll,
}: {
  message: Message;
  emoji: string;
  count: number;
  onViewAll: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const people = useInfiniteQuery(
    messageReactionsOptions(organizationId, message.conversationId, message.id, emoji, "preview"),
  );
  const items = people.data?.pages.flatMap((page) => page.items).slice(0, 3);
  return (
    <>
      <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <span className="text-base text-foreground" aria-hidden="true">
          {emoji}
        </span>
        {count === 1 ? "1 person reacted" : `${count} people reacted`}
      </p>
      {people.isPending && (
        <ul className="mt-1" aria-label="Loading reactions" aria-busy="true">
          {Array.from({ length: Math.min(count, 3) }, (_, index) => (
            <Item key={index} asChild size="xs">
              <li aria-hidden="true">
                <ItemMedia>
                  <Skeleton className="size-6" />
                </ItemMedia>
                <ItemContent>
                  <Skeleton className="h-4 w-24" />
                </ItemContent>
              </li>
            </Item>
          ))}
        </ul>
      )}
      {!people.isPending &&
        (people.isError ? (
          <ReactionNotice error={people.error} onRetry={() => void people.refetch()} />
        ) : (
          <ul className="mt-1" aria-label="People who reacted">
            {items?.map((person) => (
              <ReactionPerson key={person.actorId} person={person} />
            ))}
          </ul>
        ))}
      {count > 3 && (
        <div className="mt-1 border-t pt-2">
          <Button variant="ghost" size="sm" className="w-full justify-between" onClick={onViewAll}>
            <span>
              <span className="text-muted-foreground">+{count - 3} more</span>
              <span className="mx-2 text-muted-foreground">·</span>View all
            </span>
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      )}
    </>
  );
}

export function ReactionPeopleDialog({
  message,
  initialEmoji,
  onClose,
  restoreFocus,
}: {
  message: Message;
  initialEmoji: string;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const [emoji, setEmoji] = useState(initialEmoji);
  const modal = modalDialogProps({ onClose, onRestoreFocus: restoreFocus });
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>Reactions</DialogTitle>
          <Tabs value={emoji} onValueChange={setEmoji} className="mt-2">
            <TabsList
              aria-label="Filter reactions"
              className="max-w-full justify-start overflow-x-auto"
            >
              <TabsTrigger value="">All</TabsTrigger>
              {message.reactions.map((reaction) => (
                <TabsTrigger
                  key={reaction.emoji}
                  value={reaction.emoji}
                  aria-label={`${reaction.emoji}, ${reaction.count}`}
                >
                  {reaction.emoji} <span className="text-muted-foreground">{reaction.count}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </DialogHeader>
        <DialogBody>
          <ReactionList key={emoji} message={message} emoji={emoji || undefined} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function ReactionList({ message, emoji }: { message: Message; emoji?: string }) {
  const { organizationId } = useWorkspaceScope();
  const people = useInfiniteQuery(
    messageReactionsOptions(organizationId, message.conversationId, message.id, emoji, "list"),
  );
  const { data, hasNextPage, isFetchingNextPage, fetchNextPage } = people;
  if (people.isPending || (people.isError && !data))
    return <ReactionNotice error={people.error} onRetry={() => void people.refetch()} />;
  const items = data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <div>
      {items.length ? (
        <ul aria-label="People who reacted">
          {items.map((person) => (
            <ReactionPerson key={person.actorId} person={person} showEmojis={!emoji} />
          ))}
        </ul>
      ) : (
        <ContentNotice variant="inline" title="No reactions yet" />
      )}
      {people.isFetchNextPageError && (
        <p role="status" className="py-2 text-sm text-muted-foreground">
          Couldn’t load more reactions. Try again.
        </p>
      )}
      {hasNextPage && (
        <PendingButton
          size="sm"
          variant="ghost"
          className="mt-2 w-full"
          pending={isFetchingNextPage}
          onClick={() => void fetchNextPage({ cancelRefetch: false })}
        >
          Load more
        </PendingButton>
      )}
    </div>
  );
}

function ReactionPerson({ person, showEmojis = false }: { person: Reactor; showEmojis?: boolean }) {
  const actor = actorIdentity(person);
  return (
    <Item asChild size="xs">
      <li>
        <ItemMedia>
          <ActorAvatar actor={actor} />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <PersonCardTarget actorId={person.actorId} name={person.name}>
            <span className="block truncate rounded-sm text-sm underline-offset-2 hover:underline">
              {person.self ? "You" : person.name}
            </span>
          </PersonCardTarget>
        </ItemContent>
        {showEmojis && (
          <ItemActions className="max-w-1/2">
            <span className="text-right wrap-anywhere" aria-label="Reactions">
              {person.emojis.join(" ")}
            </span>
          </ItemActions>
        )}
      </li>
    </Item>
  );
}

function ReactionNotice({ error, onRetry }: { error: Error | null; onRetry: () => void }) {
  if (!error) return <LoadingState label="Loading reactions" variant="compact" rows={2} />;
  return (
    <div className="py-3 text-sm text-muted-foreground" role="status">
      Couldn’t load reactions.{" "}
      <Button size="xs" variant="link" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
