import type { ActivityAction } from "@substrate/contracts/activity";
import type { ConversationKind } from "@substrate/contracts/messaging/input";

import { Link } from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { activityTime, orderActivity } from "./activity-format";
import { discussionConversationName } from "@/components/context/discussions/conversation-name";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RecordSection } from "@/components/layout/record-section";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import type { ActorIdentity } from "@/lib/actors/identity";
import type { RecordLink } from "@/lib/navigation/record-links";
import { listPhase } from "@/lib/resource-state";
import { ChevronDown, CircleDot, Link2, MessageCircle, MessageSquare, Unlink } from "lucide-react";

type ActivityEvent = {
  id: string;
  action: ActivityAction;
  /** What the actor did, after their name, such as "linked". */
  text: string;
  actor: ActorIdentity;
  createdAt: string;
  source: {
    link: RecordLink;
    conversationName: string | null;
    conversationKind?: ConversationKind;
    private?: boolean;
  } | null;
};

const collapsedCount = 5;

const icons: Partial<Record<ActivityAction, typeof CircleDot>> = {
  created_from_message: MessageSquare,
  discussion_linked: Link2,
  discussion_unlinked: Unlink,
};

/** A record's change history, newest first. */
export function ActivityLog({
  items,
  loading,
  error,
  onRetry,
  label = "Activity",
  notice,
  more,
}: {
  items: ActivityEvent[];
  loading: boolean;
  error?: Error | null;
  onRetry: () => void;
  label?: string;
  notice?: ReactNode;
  more?: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const hidden = items.length - collapsedCount;
  const ordered = orderActivity(items);
  const shown = expanded || hidden <= 0 ? ordered : ordered.slice(0, collapsedCount);
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <RecordSection
        aria-label={label}
        className="group/activity"
        title={
          <CollapsibleTrigger asChild>
            <Button type="button" variant="disclosure" size="xs" className="-ml-2">
              Activity
              {items.length > 0 && <span className="font-normal tabular-nums">{items.length}</span>}
              <ChevronDown
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-data-[state=closed]/activity:-rotate-90"
              />
            </Button>
          </CollapsibleTrigger>
        }
      >
        <CollapsibleContent>
          {notice || (
            <ListBody
              phase={listPhase({ items: shown, loading, error })}
              loading={
                <div role="status">
                  <span className="sr-only">Loading activity</span>
                  <ul aria-hidden="true">
                    {[0, 1, 2].map((i) => (
                      <ActivityRowSkeleton key={i} />
                    ))}
                  </ul>
                </div>
              }
              error={
                <ErrorState variant="compact" title="Couldn’t load activity" onRetry={onRetry} />
              }
              empty={<ContentNotice variant="inline" title="No activity yet" />}
              stale={<StaleNotice title="Couldn’t load activity" onRetry={onRetry} />}
            >
              {(rows) => (
                <>
                  <p className="mb-2 text-xs text-muted-foreground">Newest first</p>
                  <ol aria-label="Activity, newest first">
                    {rows.map((event) => (
                      <ActivityRow key={event.id} event={event} />
                    ))}
                  </ol>
                  {hidden > 0 && (
                    <Button
                      type="button"
                      size="xs"
                      variant="disclosure"
                      className="mt-1 -ml-2"
                      aria-expanded={expanded}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded ? "Show less" : `Show ${hidden} more`}
                    </Button>
                  )}
                  {(expanded || hidden <= 0) && more}
                </>
              )}
            </ListBody>
          )}
        </CollapsibleContent>
      </RecordSection>
    </Collapsible>
  );
}

function ActivityRow({ event }: { event: ActivityEvent }) {
  const Icon = icons[event.action] ?? CircleDot;
  const time = activityTime(event.createdAt);
  return (
    <ActivityRowLayout
      icon={<Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
      content={
        <>
          <ActorAvatar actor={event.actor} size="xs" />
          <span className="max-w-full truncate font-medium">{event.actor.name}</span>
          <ActorKindTag actor={event.actor} size="sm" className="shrink-0" />
          <span className="max-w-full truncate text-muted-foreground">{event.text}</span>
          {event.source && (
            <Link
              {...event.source.link}
              className="inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-sm bg-muted px-1 font-medium outline-none hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring"
            >
              {event.source.conversationKind ? (
                <ConversationKindIcon
                  kind={event.source.conversationKind}
                  private={event.source.private}
                  className="size-3 shrink-0 text-muted-foreground"
                />
              ) : (
                <MessageCircle
                  aria-hidden="true"
                  className="size-3 shrink-0 text-muted-foreground"
                />
              )}
              <span className="truncate">{discussionConversationName(event.source)}</span>
            </Link>
          )}
        </>
      }
      meta={
        time && (
          <time
            dateTime={time.iso}
            aria-label={time.full}
            title={time.full}
            className="whitespace-nowrap tabular-nums"
          >
            {time.label}
          </time>
        )
      }
    />
  );
}

function ActivityRowLayout({
  icon,
  content,
  meta,
}: {
  icon: ReactNode;
  content: ReactNode;
  meta: ReactNode;
}) {
  return (
    <Item asChild size="xs" className="-mx-2.5 w-auto">
      <li>
        <ItemMedia>{icon}</ItemMedia>
        <ItemContent className="min-w-0">
          <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 sm:flex-nowrap">
            {content}
          </span>
        </ItemContent>
        <ItemActions className="shrink-0">
          <span className="text-xs text-muted-foreground">{meta}</span>
        </ItemActions>
      </li>
    </Item>
  );
}

function ActivityRowSkeleton() {
  return (
    <ActivityRowLayout
      icon={<SkeletonText width="0.875rem" className="h-3.5 shrink-0" />}
      content={
        <>
          <SkeletonText width="1.25rem" className="h-5 shrink-0 rounded-full" />
          <SkeletonText width="12rem" />
        </>
      }
      meta={<SkeletonText width="2rem" />}
    />
  );
}
