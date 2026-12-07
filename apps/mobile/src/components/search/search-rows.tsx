import { contextEntityTypes } from "@substrate/contracts/context/input";
import type { PersonSearchMatch } from "@substrate/contracts/context/search-items";
import { formatRelativeTime } from "@substrate/contracts/format/date";
import { taskStatusLabels } from "@substrate/contracts/tasks";

import type { ReactNode } from "react";
import { ActivityIndicator, View } from "react-native";

import { entityKinds } from "./entity-kinds";
import { AgentFace } from "@/components/messaging/shared/agent-face";
import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { TaskStatusIcon } from "@/features/records/ui/rows";
import type { SearchResult } from "@/features/search/workspace-search";
import { cn } from "@/lib/utils";
import { Bot, Hash, LockKeyhole, MessageCircle, Users } from "lucide-react-native";

function conversationIcon(item: SearchResult) {
  if (item.conversationKind === "agent_dm") return Bot;
  if (item.conversationKind === "dm") return MessageCircle;
  if (item.conversationKind === "group") return Users;
  return item.private ? LockKeyhole : Hash;
}

function conversationNoun(item: SearchResult) {
  if (item.conversationKind === "dm") return "Direct message";
  if (item.conversationKind === "agent_dm") return "Agent DM";
  if (item.conversationKind === "group") return "Group";
  return item.private ? "Private channel" : "Channel";
}

/** Where a message was sent, as the web's `Place`: `#name` for an open channel. */
function place(item: SearchResult) {
  const name = item.conversationName ?? "a conversation";
  if (!item.conversationKind) return name;
  return item.conversationKind === "channel" && !item.private ? `#${name}` : name;
}

/** The matched words of the title in medium weight, as the web `Highlight`. */
function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return text;
  const parts: ReactNode[] = [];
  const lower = text.toLowerCase();
  let start = 0;
  for (let index = lower.indexOf(needle); index >= 0; index = lower.indexOf(needle, start)) {
    if (index > start) parts.push(text.slice(start, index));
    parts.push(
      <Text key={index} className="text-sm font-medium text-foreground">
        {text.slice(index, index + needle.length)}
      </Text>,
    );
    start = index + needle.length;
  }
  parts.push(text.slice(start));
  return parts;
}

function describe(item: SearchResult) {
  const recordKind = contextEntityTypes.find((kind) => kind === item.kind);
  if (recordKind) {
    const { icon, label } = entityKinds[recordKind];
    const detail = [item.locationTitle, item.status && taskStatusLabels[item.status]]
      .filter(Boolean)
      .join(" · ");
    return {
      icon: item.status ? (
        <TaskStatusIcon status={item.status} />
      ) : (
        <Icon as={icon} className="size-4 text-muted-foreground" />
      ),
      title: item.title,
      kind: label,
      detail: detail || label,
    };
  }
  if (item.kind === "message")
    return {
      icon: <Icon as={entityKinds.message.icon} className="size-4 text-muted-foreground" />,
      title: item.excerpt ?? item.title,
      kind: entityKinds.message.label,
      detail: [
        place(item),
        item.authorName,
        item.createdAt ? formatRelativeTime(item.createdAt) : undefined,
      ]
        .filter(Boolean)
        .join(" · "),
    };
  const noun = conversationNoun(item);
  return {
    icon: <Icon as={conversationIcon(item)} className="size-4 text-muted-foreground" />,
    title: item.title,
    kind: noun,
    detail: noun,
  };
}

const rowClass = "min-h-11 flex-row gap-2 rounded-md px-2 py-1.5 active:bg-row-hover";

/** A record, message or conversation result, as the web `SearchResult`. */
export function SearchResultRow({
  item,
  query,
  onPress,
}: {
  item: SearchResult;
  query: string;
  onPress: () => void;
}) {
  const { icon, title, kind, detail } = describe(item);
  return (
    <Pressable
      role="link"
      pressScale={false}
      accessibilityLabel={`${kind}: ${title}`}
      className={cn(rowClass, "items-start")}
      onPress={onPress}
    >
      <View className="mt-0.5 size-4 items-center justify-center">{icon}</View>
      <View className="min-w-0 flex-1">
        <Text className="text-sm" numberOfLines={2}>
          <Highlight text={title} query={query} />
        </Text>
        {detail ? (
          <Text className="mt-0.5 text-xs text-muted-foreground" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A channel result with its members and Join, as the web `ChannelSearchResult`. */
export function ChannelResultRow({
  item,
  joining,
  onJoin,
  onPress,
}: {
  item: SearchResult;
  joining: boolean;
  onJoin: () => void;
  onPress: () => void;
}) {
  const members = item.memberCount === 1 ? "1 member" : `${item.memberCount ?? 0} members`;
  return (
    <Pressable
      role="link"
      pressScale={false}
      accessibilityLabel={`Channel: ${item.title}`}
      className={cn(rowClass, "items-center")}
      onPress={onPress}
    >
      <Icon as={item.private ? LockKeyhole : Hash} className="size-4 text-muted-foreground" />
      <View className="min-w-0 flex-1">
        <Text className="text-sm" numberOfLines={2}>
          {item.title}
        </Text>
        <Text className="text-xs text-muted-foreground">{members}</Text>
      </View>
      {item.membership === "joined" ? (
        <Text className="w-14 text-center text-xs text-muted-foreground">Joined</Text>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="min-h-9 w-16 px-2"
          accessibilityLabel={`Join ${item.title}`}
          accessibilityState={{ busy: joining }}
          disabled={joining}
          onPress={onJoin}
        >
          {joining ? <ActivityIndicator size="small" /> : <Text className="text-xs">Join</Text>}
        </Button>
      )}
    </Pressable>
  );
}

/** A person or agent who matches; choosing them opens the direct message. */
export function PersonResultRow({
  match,
  pending,
  disabled,
  onPress,
}: {
  match: PersonSearchMatch;
  pending: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="button"
      pressScale={false}
      accessibilityLabel={`Message ${match.item.name}`}
      accessibilityState={{ busy: pending, disabled }}
      disabled={disabled}
      className={cn(rowClass, "items-center")}
      onPress={onPress}
    >
      {match.kind === "agent" ? (
        <AgentFace name={match.agent.name} code={match.agent.avatar} size="md" ambient="off" />
      ) : (
        <PersonAvatar name={match.person.name} image={match.person.image} size="md" />
      )}
      <View className="min-w-0 flex-1">
        <Text className="text-sm" numberOfLines={1}>
          {match.item.name}
        </Text>
        {match.item.detail ? (
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {match.item.detail}
          </Text>
        ) : null}
      </View>
      {pending ? <ActivityIndicator size="small" /> : null}
    </Pressable>
  );
}

/** Three placeholder rows while the first page loads. */
export function SearchResultsLoading({ browsing }: { browsing: boolean }) {
  return (
    <View role="progressbar" accessibilityLabel="Searching workspace">
      {[0, 1, 2].map((index) => (
        <View key={index} className={cn(rowClass, browsing ? "items-center" : "items-start")}>
          <Skeleton className="size-4" />
          <View className="flex-1 gap-1.5">
            <Skeleton className="h-3.5 w-48" />
            <Skeleton className="h-3 w-28" />
          </View>
        </View>
      ))}
    </View>
  );
}
