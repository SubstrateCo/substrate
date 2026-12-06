import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { MessageReferencePurpose } from "@substrate/contracts/messaging/references";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useId, useState, type ReactNode } from "react";

import { ReferencedMessageBody } from "../references/referenced-message-body";
import { pageMessageContext, type MessageContextState } from "../references/use-message-references";
import { discussionConversationName } from "./conversation-name";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RecordSection } from "@/components/layout/record-section";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useDelayedLoading } from "@/hooks/timing/use-delayed-loading";
import { actorIdentity } from "@/lib/actors/identity";
import { messageLink, type MessageSource, type RecordLink } from "@/lib/navigation/record-links";
import { listPhase, resourceState, type ListPhase } from "@/lib/resource-state";
import { messagePageOptions, relatedContextOptions } from "@/queries/context/links";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { cn } from "cn";
import { ChevronDown, MessageCircle, MessageSquareReply, MessagesSquare } from "lucide-react";

type Discussion = {
  messageId: string;
  purpose: MessageReferencePurpose | "discussion";
  link: RecordLink;
  conversationId: string;
  conversationName: string | null;
  conversationKind?: ConversationKind;
  /** The type of the record whose own discussion holds the message. */
  discussionType?: EntityType | null;
  private?: boolean;
  authorName: string | null;
  authorImage?: string | null;
  authorAvatar?: AgentAvatarCode | null;
  authorType?: "human" | "agent";
  createdAt: string;
  body: string;
  deletedAt?: string | null;
  replyCount?: number;
};

export function WorkDiscussions({
  entityId,
  label = "Related discussions",
  emptyTitle = "No linked discussions",
  variant,
  children,
  visible = true,
  sourceType,
}: {
  entityId: string;
  sourceType?: MessageSource["type"];
  label?: string;
  emptyTitle?: string;
  variant?: "inspector" | "page";
  children?: ReactNode;
  visible?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const [open, setOpen] = useState<boolean>();
  const related = useQuery({
    ...relatedContextOptions(organizationId, entityId),
    enabled: visible,
  });
  const conversations = useQuery({
    ...conversationsQueryOptions(organizationId),
    enabled: visible,
  });
  const items: Discussion[] = (resourceState(related).data ?? []).map((item) => {
    const conversation = conversations.data?.find((entry) => entry.id === item.conversationId);
    return {
      ...item,
      conversationKind: conversation?.kind,
      private: conversation?.private,
      link: messageLink(
        organizationId,
        item.conversationId,
        item.messageId,
        sourceType && { type: sourceType, entityId },
      ),
    };
  });
  const seen = new Set<string>();
  const uniqueRows = items.filter((item) => {
    const key = `${item.messageId}:${item.purpose}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // References resolve in their message's context, as in the conversation itself.
  const messageIds = new Map<string, string[]>();
  for (const item of uniqueRows) {
    if (item.deletedAt) continue;
    const ids = messageIds.get(item.conversationId) ?? [];
    if (!ids.includes(item.messageId)) ids.push(item.messageId);
    messageIds.set(item.conversationId, ids);
  }
  const conversationIds = [...messageIds.keys()];
  const pages = useQueries({
    queries: conversationIds.map((conversationId) => ({
      ...messagePageOptions(organizationId, conversationId, messageIds.get(conversationId)!),
      enabled: visible,
    })),
  });
  const contextOf = (item: Discussion) => {
    const page = pages[conversationIds.indexOf(item.conversationId)];
    return page ? pageMessageContext(page, item.messageId) : undefined;
  };
  const phase = listPhase({ items: uniqueRows, loading: related.isPending, error: related.error });
  const onRetry = () => void related.refetch();
  if (variant === "page")
    return (
      <section aria-label={label} className="flex flex-1 flex-col gap-3">
        {children}
        <DiscussionsBody
          phase={phase}
          contextOf={contextOf}
          onRetry={onRetry}
          empty={
            <ContentNotice
              icon={MessagesSquare}
              title="No discussions yet"
              description="Messages linked to this record appear here when you can read them."
            />
          }
        />
      </section>
    );
  if (phase.status === "empty" || phase.status === "loading")
    return (
      <RecordSection aria-label={label} title={label}>
        {phase.status === "loading" ? (
          <LoadingState label="Loading discussions" variant="inline" />
        ) : (
          <ContentNotice variant="inline" title={emptyTitle} />
        )}
      </RecordSection>
    );
  const expanded = open ?? true;
  return (
    <Collapsible asChild open={expanded} onOpenChange={setOpen}>
      <RecordSection
        aria-label={label}
        className="group/discussions"
        title={
          <CollapsibleTrigger asChild>
            <Button type="button" variant="disclosure" size="xs" className="-ml-2">
              {label}
              {"items" in phase && (
                <span className="font-normal tabular-nums">{phase.items.length}</span>
              )}
              <ChevronDown
                aria-hidden="true"
                className="transition-transform duration-150 ease-out group-data-[state=closed]/discussions:-rotate-90"
              />
            </Button>
          </CollapsibleTrigger>
        }
      >
        <CollapsibleContent>
          <div className="grid gap-2">
            {children}
            <DiscussionsBody
              phase={phase}
              contextOf={contextOf}
              onRetry={onRetry}
              empty={null}
            />
          </div>
        </CollapsibleContent>
      </RecordSection>
    </Collapsible>
  );
}

function DiscussionsBody({
  phase,
  contextOf,
  onRetry,
  empty,
}: {
  phase: ListPhase<Discussion>;
  contextOf: (item: Discussion) => MessageContextState | undefined;
  onRetry: () => void;
  empty: ReactNode;
}) {
  return (
    <ListBody
      phase={phase}
      loading={<DiscussionLoading />}
      error={<ErrorState variant="compact" title="Couldn’t load discussions" onRetry={onRetry} />}
      empty={empty}
      stale={<StaleNotice title="Couldn’t load discussions" onRetry={onRetry} />}
    >
      {(rows) =>
        rows.length > 0 && (
          <ul className="space-y-2">
            {rows.map((item) => (
              <DiscussionItem
                key={`${item.messageId}:${item.purpose}`}
                item={item}
                context={contextOf(item)}
              />
            ))}
          </ul>
        )
      }
    </ListBody>
  );
}

function DiscussionLoading() {
  const showLoading = useDelayedLoading(true);
  return (
    <div role="status" className={cn(!showLoading && "invisible")}>
      <span className="sr-only">Loading discussions</span>
      <ul aria-hidden="true" className="space-y-2">
        <DiscussionItemSkeleton />
        <DiscussionItemSkeleton />
      </ul>
    </div>
  );
}

function DiscussionItem({
  item,
  context,
}: {
  item: Discussion;
  context?: MessageContextState;
}) {
  const descriptionId = useId();
  const conversation = discussionConversationName(item);
  // A record's own discussion is named after its record type, such as "Deal discussion".
  const record = item.discussionType ? recordTypes[item.discussionType].label : "Record";
  const title = `${
    {
      source: "Created from a discussion",
      mention: "Related discussion",
      association: "Related discussion",
      discussion: `${record} discussion`,
    }[item.purpose]
  } · ${conversation}`;
  const relationship = {
    source: "Created from this discussion",
    mention: "Linked through a reference",
    association: "Linked work",
    discussion: `Discussed on a ${record.toLowerCase()}`,
  }[item.purpose];
  const author = actorIdentity({
    type: item.authorType,
    name: item.authorName ?? "Unknown author",
    image: item.authorImage,
    avatar: item.authorAvatar,
  });
  return (
    <DiscussionItemLayout
      avatar={<ActorAvatar actor={author} className="mt-0.5" />}
      meta={
        <>
          {item.conversationKind ? (
            <ConversationKindIcon
              kind={item.conversationKind}
              private={item.private}
              className="size-3.5 shrink-0"
            />
          ) : (
            <MessageCircle aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          {/* Stretch the link over the card. A card-wide <a> would nest Markdown links. */}
          <Link
            {...item.link}
            aria-label={title}
            aria-describedby={descriptionId}
            className="truncate font-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            {conversation}
          </Link>
          <span aria-hidden="true">·</span>
          <Timestamp value={item.createdAt} className="relative z-10 shrink-0" />
        </>
      }
      descriptionId={descriptionId}
      content={
        <>
          <div className="flex min-w-0 items-center gap-1.5 text-sm">
            <span className="truncate font-medium">{author.name}</span>
            <ActorKindTag actor={author} className="shrink-0" />
          </div>
          {item.deletedAt ? (
            <p className="text-sm text-muted-foreground italic">Message deleted</p>
          ) : (
            context && <DiscussionBody body={item.body} context={context} />
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-muted-foreground">
            {!!item.replyCount && (
              <span className="flex items-center gap-1">
                <MessageSquareReply aria-hidden="true" className="size-3.5" />
                {item.replyCount} {item.replyCount === 1 ? "reply" : "replies"}
              </span>
            )}
            <span>{relationship}</span>
          </div>
        </>
      }
    />
  );
}

function DiscussionItemLayout({
  avatar,
  meta,
  content,
  descriptionId,
}: {
  avatar: ReactNode;
  meta: ReactNode;
  content: ReactNode;
  descriptionId?: string;
}) {
  return (
    <Item asChild variant="outline" className="relative items-start">
      <li>
        <ItemMedia>{avatar}</ItemMedia>
        <ItemContent className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {meta}
          </div>
          <div id={descriptionId} className="flex min-w-0 flex-col gap-1">
            {content}
          </div>
        </ItemContent>
      </li>
    </Item>
  );
}

function DiscussionItemSkeleton() {
  return (
    <DiscussionItemLayout
      avatar={<SkeletonText width="1.5rem" className="mt-0.5 h-6 shrink-0 rounded-full" />}
      meta={<SkeletonText width="9rem" />}
      content={
        <>
          <div className="text-sm">
            <SkeletonText width="6rem" />
          </div>
          <div className="text-sm">
            <SkeletonText width="80%" />
          </div>
          <div className="pt-1 text-xs">
            <SkeletonText width="8rem" />
          </div>
        </>
      }
    />
  );
}

function DiscussionBody({ body, context }: { body: string; context: MessageContextState }) {
  const [overflows, setOverflows] = useState(false);
  function ref(element: HTMLDivElement) {
    const observer = new ResizeObserver(() =>
      setOverflows(element.scrollHeight > element.clientHeight),
    );
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }
  return (
    <div
      ref={ref}
      className={cn(
        "max-h-48 overflow-hidden [&_:is(a,table,pre)]:relative [&_:is(a,table,pre)]:z-10",
        overflows && "mask-b-from-70%",
      )}
    >
      <ReferencedMessageBody context={context} body={body} />
    </div>
  );
}
