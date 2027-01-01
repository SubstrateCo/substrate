import { contextEntityTypes, type ContextSearchKind } from "@substrate/contracts/context/input";
import type { ChannelMembership, ConversationKind } from "@substrate/contracts/messaging/input";
import { taskStatusLabels, type TaskStatus } from "@substrate/contracts/tasks";

import { useRef, type ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { IntentLink } from "@/components/links/intent-link";
import { ConversationKindIcon } from "@/components/messaging/conversations/conversation-kind-icon";
import { entityKinds } from "@/components/records/entity-kinds";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { taskPreview, useTaskPreviewFields } from "@/components/tasks/task-preview-fields";
import { CommandItem } from "@/components/ui/command";
import { formatFullTimestamp, formatRelativeTime } from "@/lib/format/date";
import { conversationLabel } from "@/lib/messaging/conversations";
import type { RecordLink } from "@/lib/navigation/record-links";
import type { NavigationIntent } from "@/queries/navigation/intent-prefetch";
import { CornerDownLeft, LockKeyhole } from "lucide-react";

export type SearchResultItem = {
  id: string;
  kind: ContextSearchKind;
  title: string;
  link: RecordLink;
  intent?: NavigationIntent;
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

const conversationNouns: Partial<Record<ConversationKind, string>> = {
  dm: "Direct message",
  agent_dm: "Agent DM",
  group: "Group",
};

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
  const recordKind = contextEntityTypes.find((kind) => kind === item.kind);
  if (recordKind) {
    const { icon: Icon, label } = entityKinds[recordKind];
    const detail = [item.locationTitle, item.status && taskStatusLabels[item.status]]
      .filter(Boolean)
      .join(" · ");
    return {
      icon: item.status ? (
        <TaskStatusIcon status={item.status} />
      ) : (
        <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
      ),
      title: item.title,
      kind: label,
      detail: detail || label,
    };
  }
  if (item.kind === "message") {
    const MsgIcon = entityKinds.message.icon;
    const name = item.conversationName ?? "a conversation";
    const locked = item.conversationKind === "channel" && item.private;
    return {
      icon: <MsgIcon className="size-4 text-muted-foreground" aria-hidden="true" />,
      title: item.excerpt ?? item.title,
      kind: entityKinds.message.label,
      detail: (
        <>
          {locked && (
            <LockKeyhole aria-hidden="true" className="mr-1 inline size-3 -translate-y-px" />
          )}
          {item.conversationKind
            ? conversationLabel({ kind: item.conversationKind, private: item.private, name })
            : name}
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
  }
  const channel = item.kind === "channel";
  const channelLabel = item.private ? "Private channel" : "Channel";
  const noun =
    item.conversationKind && item.conversationKind !== "channel"
      ? conversationNouns[item.conversationKind]
      : channelLabel;
  return {
    icon: (
      <ConversationKindIcon
        kind={channel ? "channel" : (item.conversationKind ?? "channel")}
        private={item.private}
        className="size-4 text-muted-foreground"
      />
    ),
    title: item.title,
    kind: channel ? "Channel" : noun,
    detail: channel && (item.memberCount === 1 ? "1 member" : `${item.memberCount ?? 0} members`),
  };
}

export function SearchResult({
  item,
  query,
  joining,
  onJoin,
  selected,
}: {
  item: SearchResultItem;
  query: string;
  joining: boolean;
  onJoin: () => void;
  selected: boolean;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  const display = useTaskPreviewFields(item.kind === "task");
  const { icon, title, kind, detail } = describe(taskPreview(item, display));
  const channel = item.kind === "channel";
  return (
    <div className="px-1">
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
    </div>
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
  action: ReactNode;
}) {
  if (action) {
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
  }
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
          <div key={i} className="px-1">
            <div
              className={`flex min-w-0 items-center gap-2 px-2 py-1.5 text-sm max-sm:min-h-11 ${browsing ? "" : "items-start"}`}
            >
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
          </div>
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
  if (item.membership === "joined") {
    return (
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
    );
  }
  return (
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
