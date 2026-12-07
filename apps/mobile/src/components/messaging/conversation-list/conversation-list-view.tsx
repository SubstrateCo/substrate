import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";
import type { SidebarGroup } from "@substrate/contracts/messaging/sidebar-rows";
import type { PresenceState } from "@substrate/contracts/presence";

import type { ReactElement, ReactNode } from "react";
import { ScrollView, View, type RefreshControlProps } from "react-native";

import { ConversationRow } from "./conversation-row";
import { useListMotion, useEnterMotion } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { SidebarConversation } from "@/features/messaging/conversations/conversation-rules";
import { countLabel } from "@/features/messaging/format";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { cn } from "@/lib/utils";
import {
  ChevronRight,
  Compass,
  Ellipsis,
  FolderPlus,
  Inbox,
  MessageSquarePlus,
  Settings,
  X,
} from "lucide-react-native";
import Animated, { FadeOut } from "react-native-reanimated";

const emptyLabels = {
  channel: "No channels yet",
  dm: "No conversations yet",
  partner: null,
} as const;

export type RowHandlers = {
  viewerId: string;
  selectedId?: string;
  onSelect: (id: string) => void;
  onPreload?: (id: string) => void;
  onMenu: (conversation: SidebarConversation, filed: boolean) => void;
  /** A direct message partner's presence. */
  presenceFor?: (conversation: SidebarConversation) => PresenceState | "unknown" | undefined;
};

function Row({
  conversation,
  filed = false,
  handlers,
}: {
  conversation: SidebarConversation;
  filed?: boolean;
  handlers: RowHandlers;
}) {
  return (
    <ConversationRow
      conversation={conversation}
      viewerId={handlers.viewerId}
      selected={conversation.id === handlers.selectedId}
      filed={filed}
      presence={handlers.presenceFor?.(conversation)}
      onPress={() => handlers.onSelect(conversation.id)}
      onPressIn={handlers.onPreload ? () => handlers.onPreload!(conversation.id) : undefined}
      onMenu={() => handlers.onMenu(conversation, filed)}
    />
  );
}

/** A section's title: it folds the section, and shows how many it hides while folded. */
function SectionTitle({
  label,
  count,
  collapsed,
  actions,
  onToggle,
}: {
  label: string;
  count: number;
  collapsed: boolean;
  actions?: ReactNode;
  onToggle: () => void;
}) {
  return (
    <View className="h-12 flex-row items-center gap-1 pl-1 pr-1 pt-3">
      <Button
        variant="ghost"
        pressScale={false}
        accessibilityState={{ expanded: !collapsed }}
        onPress={onToggle}
        accessibilityLabel={`${label}${collapsed && count ? `, ${countLabel(count, "conversation", "conversations")}` : ""}`}
        className="min-h-9 min-w-0 flex-1 flex-row items-center justify-start gap-1 px-2 py-0"
      >
        <Text
          className="shrink text-xs font-medium text-muted-foreground"
          accessibilityRole="header"
          numberOfLines={1}
        >
          {label}
        </Text>
        {collapsed && count > 0 ? (
          <Text className="text-xs tabular-nums text-muted-foreground">{count}</Text>
        ) : null}
        <Icon
          as={ChevronRight}
          className={cn("size-3.5 text-muted-foreground", !collapsed && "rotate-90")}
        />
      </Button>
      {actions}
    </View>
  );
}

/** A section that glides into its new place when a section above it folds or opens. */
function Glide({ children }: { children: ReactNode }) {
  const { layout } = useListMotion("fade");
  return <Animated.View layout={layout}>{children}</Animated.View>;
}

/** A section's rows, which fade in as it opens and out as it folds, as the web sidebar's do. */
function SectionBody({ children }: { children: ReactNode }) {
  const entering = useEnterMotion("fade");
  return (
    <Animated.View entering={entering} exiting={FadeOut.duration(150)}>
      <View className="gap-0.5">{children}</View>
    </Animated.View>
  );
}

function ShortcutRow({
  icon,
  label,
  onPress,
}: {
  icon: typeof Compass;
  label: string;
  onPress: () => void;
}) {
  return (
    <Button
      variant="ghost"
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-12 flex-row items-center justify-start gap-3 rounded-md px-3 py-0"
    >
      <View className="w-6 items-center">
        <Icon as={icon} className="size-4 text-muted-foreground" />
      </View>
      <Text className="flex-1 text-[15px] text-muted-foreground">{label}</Text>
    </Button>
  );
}

export function ConversationListView({
  groups,
  recent,
  collapsed,
  handlers,
  loading,
  error,
  browsableCount,
  invitationCount,
  refreshControl,
  onToggle,
  onSectionMenu,
  onNewSection,
  onRetry,
  onNew,
  onBrowse,
  onManage,
  onInvitations,
  onClose,
}: {
  groups?: SidebarGroup<SidebarConversation>[];
  recent: SidebarConversation[];
  /** Folded sections by key: a built-in kind, a section ID, or `recent`. */
  collapsed: Record<string, boolean>;
  handlers: RowHandlers;
  loading: boolean;
  error: unknown;
  browsableCount: number;
  invitationCount: number;
  refreshControl?: ReactElement<RefreshControlProps>;
  onToggle: (key: string, collapsed: boolean) => void;
  onSectionMenu: (section: SidebarSection, index: number) => void;
  onNewSection: () => void;
  onRetry: () => void;
  onNew: () => void;
  onBrowse: () => void;
  onManage?: () => void;
  onInvitations: () => void;
  onClose?: () => void;
}) {
  const empty = groups?.every((group) => !group.items.length);
  return (
    <View className="flex-1 bg-surface" testID="conversation-list">
      <View className="h-12 flex-row items-center border-b border-border pl-4 pr-1">
        <Text className="flex-1 text-base font-semibold" accessibilityRole="header">
          Messages
        </Text>
        {groups ? (
          <Button
            variant="ghost"
            size="icon"
            onPress={onNewSection}
            accessibilityLabel="New section"
          >
            <Icon as={FolderPlus} className="size-5 text-foreground" />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          onPress={onNew}
          accessibilityLabel="New message"
          testID="new-message"
        >
          <Icon as={MessageSquarePlus} className="size-5 text-foreground" />
        </Button>
        {onClose ? (
          <Button
            variant="ghost"
            size="icon"
            onPress={onClose}
            accessibilityLabel="Close conversations"
          >
            <Icon as={X} className="size-5 text-foreground" />
          </Button>
        ) : null}
      </View>
      {loading ? <LoadingRows label="Loading conversations" /> : null}
      {error && !groups ? (
        <ErrorState error={error} noun="conversations" onRetry={onRetry} />
      ) : null}
      {groups ? (
        <ScrollView contentContainerClassName="px-1 pb-8" refreshControl={refreshControl}>
          {error ? (
            <ErrorState compact error={error} noun="conversations" onRetry={onRetry} />
          ) : null}
          {recent.length ? (
            <Glide>
              <SectionTitle
                label="Recent conversations"
                count={recent.length}
                collapsed={!!collapsed.recent}
                onToggle={() => onToggle("recent", !collapsed.recent)}
              />
              {collapsed.recent ? null : (
                <SectionBody>
                  {recent.map((conversation) => (
                    <Row key={conversation.id} conversation={conversation} handlers={handlers} />
                  ))}
                </SectionBody>
              )}
            </Glide>
          ) : null}
          {invitationCount > 0 ? (
            <ShortcutRow
              icon={Inbox}
              label={`Review ${countLabel(invitationCount, "invitation", "invitations")}`}
              onPress={onInvitations}
            />
          ) : null}
          {groups.map((group, index) => {
            if (group.builtIn === "partner" && !group.items.length)
              return onManage ? (
                <ShortcutRow
                  key={group.key}
                  icon={Settings}
                  label="Manage conversations"
                  onPress={onManage}
                />
              ) : null;
            const folded = collapsed[group.key] ?? false;
            // A folded section keeps the open conversation in view, as the web sidebar does.
            const pinned = folded
              ? group.items.find((conversation) => conversation.id === handlers.selectedId)
              : undefined;
            const emptyLabel = group.builtIn
              ? emptyLabels[group.builtIn]
              : "Long-press a conversation to move it here";
            const section = group.section;
            return (
              <Glide key={group.key}>
                <View>
                  <SectionTitle
                    label={group.label}
                    count={group.items.length}
                    collapsed={folded}
                    onToggle={() => onToggle(group.key, !folded)}
                    actions={
                      section ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-9"
                          accessibilityLabel={`Options for ${section.name}`}
                          onPress={() => onSectionMenu(section, index)}
                        >
                          <Icon as={Ellipsis} className="size-4 text-muted-foreground" />
                        </Button>
                      ) : undefined
                    }
                  />
                  {pinned ? (
                    <Row conversation={pinned} filed={!!section} handlers={handlers} />
                  ) : null}
                  {folded ? null : (
                    <SectionBody>
                      {group.items.map((conversation) => (
                        <Row
                          key={conversation.id}
                          conversation={conversation}
                          filed={!!section}
                          handlers={handlers}
                        />
                      ))}
                      {!group.items.length && emptyLabel ? (
                        <Text className="px-3 py-2 text-sm text-muted-foreground">
                          {emptyLabel}
                        </Text>
                      ) : null}
                    </SectionBody>
                  )}
                </View>
                {group.builtIn === "channel" && browsableCount > 0 ? (
                  <ShortcutRow
                    icon={Compass}
                    label={`Browse ${countLabel(browsableCount, "channel", "channels")}`}
                    onPress={onBrowse}
                  />
                ) : null}
                {group.builtIn === "partner" && onManage ? (
                  <ShortcutRow icon={Settings} label="Manage conversations" onPress={onManage} />
                ) : null}
              </Glide>
            );
          })}
          {empty ? (
            <EmptyState
              title="Start a conversation"
              description="Message a teammate or create a channel for your team."
              action={
                <Button size="sm" onPress={onNew}>
                  <Text>New message</Text>
                </Button>
              }
            />
          ) : null}
        </ScrollView>
      ) : null}
    </View>
  );
}
