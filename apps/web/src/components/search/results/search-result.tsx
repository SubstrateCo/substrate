import { contextEntityTypes, type ContextSearchKind } from "@substrate/contracts/context/input";
import type { ChannelMembership, ConversationKind } from "@substrate/contracts/messaging/input";
import { taskStatusLabels, type TaskStatus } from "@substrate/contracts/tasks";

import { useRef, type ReactNode } from "react";

import { searchRowClass, SearchRowFrame } from "./search-row";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { IntentLink } from "@/components/layout/navigation/intent-link";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { CommandItem } from "@/components/ui/command";
import { formatFullTimestamp, formatRelativeTime } from "@/lib/format/date";
import { conversationLabel } from "@/lib/messaging/conversations";
import type { RecordLink } from "@/lib/navigation/record-links";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";
import { CornerDownLeft, LockKeyhole, type LucideIcon } from "lucide-react";

export type SearchResultItem = {
  id: string;
  kind: ContextSearchKind;
  title: string;
  link: RecordLink;
  intent?: NavigationIntent;
  /** The title of a child record's container, such as a task's project. */
  locationTitle?: string;
  status?: TaskStatus;
  conversationKind?: ConversationKind;
  conversationName?: string;
  private?: boolean;
  excerpt?: string;
  authorName?: string;
  createdAt?: string;
  membership?: ChannelMembership;
  memberCount?: number;
};

function conversationNoun(item: SearchResultItem) {
  if (item.conversationKind === "dm") return "Direct message";
  if (item.conversationKind === "agent_dm") return "Agent DM";
  if (item.conversationKind === "group") return "Group";
  return item.private ? "Private channel" : "Channel";
}

function Place({ item }: { item: SearchResultItem }) {
  const name = item.conversationName ?? "a conversation";
  if (!item.conversationKind) return name;
  const locked = item.conversationKind === "channel" && item.private;
  return (
    <>
      {locked && <LockKeyhole aria-hidden="true" className="mr-1 inline size-3 -translate-y-px" />}
      {conversationLabel({ kind: item.conversationKind, private: item.private, name })}
    </>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return text;
  const parts: ReactNode[] = [];
  const lower = text.toLowerCase();
  let start = 0;
  for (let index = lower.indexOf(needle); index >= 0; index = lower.indexOf(needle, start)) {
    if (index > start) parts.push(text.slice(start, index));
    parts.push(
      <mark key={index} className="bg-transparent font-medium text-foreground">
        {text.slice(index, index + needle.length)}
      </mark>,
    );
    start = index + needle.length;
  }
  parts.push(text.slice(start));
  return parts;
}

function describe(item: SearchResultItem) {
  const icon = (Icon: LucideIcon) => (
    <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
  );
  const recordKind = contextEntityTypes.find((kind) => kind === item.kind);
  if (recordKind) {
    const { icon: Icon, label } = entityKinds[recordKind];
    const detail = [item.locationTitle, item.status && taskStatusLabels[item.status]]
      .filter(Boolean)
      .join(" · ");
    return {
      icon: item.status ? <TaskStatusIcon status={item.status} /> : icon(Icon),
      title: item.title,
      kind: label,
      detail: detail || label,
    };
  }
  if (item.kind === "message")
    return {
      icon: icon(entityKinds.message.icon),
      title: item.excerpt ?? item.title,
      kind: entityKinds.message.label,
      detail: (
        <>
          <Place item={item} />
          {item.authorName && ` · ${item.authorName}`}
          {item.createdAt && (
            <>
              {" · "}
              <time dateTime={item.createdAt} title={formatFullTimestamp(item.createdAt)}>
                {formatRelativeTime(item.createdAt)}
              </time>
            </>
          )}
        </>
      ),
    };
  const channel = item.kind === "channel";
  return {
    icon: (
      <ConversationKindIcon
        kind={channel ? "channel" : (item.conversationKind ?? "channel")}
        private={item.private}
        className="size-4 text-muted-foreground"
      />
    ),
    title: item.title,
    kind: channel ? "Channel" : conversationNoun(item),
    detail: channel && (item.memberCount === 1 ? "1 member" : `${item.memberCount ?? 0} members`),
  };
}

export function SearchResult({
  item,
  query,
  joining,
  onJoin,
  selected = false,
}: {
  item: SearchResultItem;
  query: string;
  joining: boolean;
  onJoin: () => void;
  selected?: boolean;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  const { icon, title, kind, detail } = describe(item);
  const channel = item.kind === "channel";
  return (
    <SearchRowFrame>
      <CommandItem value={item.id} onSelect={() => link.current?.click()}>
        <div
          className={
            channel
              ? "flex w-full min-w-0 items-center gap-2"
              : "flex w-full min-w-0 items-start gap-2"
          }
        >
          <SearchResultContent
            icon={icon}
            detail={detail}
            action={channel && <ChannelAction item={item} joining={joining} onJoin={onJoin} />}
          >
            <IntentLink
              ref={link}
              intent={item.intent}
              active={selected}
              className={
                channel
                  ? "block truncate outline-none focus-visible:underline max-sm:wrap-anywhere max-sm:whitespace-normal"
                  : "line-clamp-2 block wrap-anywhere outline-none group-data-[selected=true]/command-item:line-clamp-none focus-visible:underline"
              }
              {...item.link}
              aria-label={`${kind}: ${title}`}
              onClick={(event) => event.stopPropagation()}
            >
              {channel ? title : <Highlight text={title} query={query} />}
            </IntentLink>
          </SearchResultContent>
        </div>
      </CommandItem>
    </SearchRowFrame>
  );
}

function SearchResultContent({
  icon,
  children,
  detail,
  action,
}: {
  icon: ReactNode;
  children: ReactNode;
  detail: ReactNode;
  action?: ReactNode;
}) {
  if (action)
    return (
      <>
        {icon}
        <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
          <span className="min-w-0 sm:flex-1">{children}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>
        </span>
        <span className="w-14 shrink-0">{action}</span>
      </>
    );
  return (
    <>
      <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1">
        {children}
        {detail && (
          <span className="mt-0.5 block truncate text-xs text-muted-foreground group-data-[selected=true]/command-item:wrap-anywhere group-data-[selected=true]/command-item:whitespace-normal">
            {detail}
          </span>
        )}
      </span>
    </>
  );
}

export function SearchResultLoading({ browsing }: { browsing: boolean }) {
  return (
    <div role="status">
      <span className="sr-only">Searching workspace</span>
      <div aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <SearchRowFrame key={i}>
            <div className={`${searchRowClass} ${browsing ? "" : "items-start"}`}>
              <SearchResultContent
                icon={<SkeletonText width="1rem" className="h-4" />}
                detail={<SkeletonText width={browsing ? "4rem" : "7rem"} />}
                action={browsing && <SkeletonText width="3.5rem" />}
              >
                <span className="block">
                  <SkeletonText width={browsing ? "9rem" : "12rem"} />
                </span>
              </SearchResultContent>
            </div>
          </SearchRowFrame>
        ))}
      </div>
    </div>
  );
}

function ChannelAction({
  item,
  joining,
  onJoin,
}: {
  item: SearchResultItem;
  joining: boolean;
  onJoin: () => void;
}) {
  return item.membership === "joined" ? (
    <span className="grid w-14 shrink-0 place-items-center text-xs">
      <span className="col-start-1 row-start-1 text-muted-foreground group-data-[selected=true]/command-item:opacity-0">
        Joined
      </span>
      <span
        aria-hidden="true"
        className="col-start-1 row-start-1 flex items-center gap-1 font-medium opacity-0 group-data-[selected=true]/command-item:opacity-100"
      >
        Open
        <CornerDownLeft className="size-3 text-muted-foreground" />
      </span>
    </span>
  ) : (
    <span className="grid w-14 max-w-full min-w-0 shrink-0 grid-cols-1">
      <PendingButton
        variant="outline"
        size="xs"
        aria-label={`Join ${item.title}`}
        pending={joining}
        onClick={(event) => {
          event.stopPropagation();
          onJoin();
        }}
      >
        Join
      </PendingButton>
    </span>
  );
}
