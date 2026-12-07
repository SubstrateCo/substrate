import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";
import type { SidebarGroup } from "@substrate/contracts/messaging/sidebar-rows";
import type { PresenceState } from "@substrate/contracts/presence";

import type { ReactElement, ReactNode } from "react";
import { ScrollView, View, type RefreshControlProps } from "react-native";

import { ConversationRow } from "./conversation-row";
import { useListMotion } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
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
  Plus,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react-native";
import Animated from "react-native-reanimated";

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
  const menu = () => handlers.onMenu(conversation, filed);
  // As the web phone row: the menu button stays beside the row, and a long press opens it too.
  return (
    <View className="flex-row items-center gap-1">
      <View className="min-w-0 flex-1">
        <ConversationRow
          conversation={conversation}
          viewerId={handlers.viewerId}
          selected={conversation.id === handlers.selectedId}
          filed={filed}
          presence={handlers.presenceFor?.(conversation)}
          onPress={() => handlers.onSelect(conversation.id)}
          onPressIn={handlers.onPreload ? () => handlers.onPreload!(conversation.id) : undefined}
          onMenu={menu}
        />
      </View>
      <SectionAction
        label={`More options for ${conversationName(conversation)}`}
        icon={Ellipsis}
        onPress={menu}
      />
    </View>
  );
}

/**
 * A small tool beside a section label or row: the web `icon-xs` button that a finger gets at 36dp
 * (`pointer-coarse:size-9`), with its 14px icon.
 */
function SectionAction({
  label,
  icon,
  onPress,
  testID,
}: {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      className="size-9"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
    >
      <Icon as={icon} className="size-3.5" />
    </Button>
  );
}

/** The web section tools: Channels browse and create; Direct messages start a message. */
function BuiltInActions({
  kind,
  onNew,
  onNewChannel,
  onBrowse,
}: {
  kind: SidebarGroup<SidebarConversation>["builtIn"];
  onNew: () => void;
  onNewChannel: () => void;
  onBrowse: () => void;
}) {
  if (kind === "channel")
    return (
      <View className="flex-row items-center gap-0.5">
        <SectionAction label="Browse channels" icon={Compass} onPress={onBrowse} />
        <SectionAction label="New channel" icon={Plus} onPress={onNewChannel} />
      </View>
    );
  if (kind === "dm")
    return <SectionAction label="New message" icon={Plus} onPress={onNew} testID="new-message" />;
  return null;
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
    <View className="h-7 flex-row items-center justify-between gap-1 pl-2 pr-1">
      <Button
        variant="disclosure"
        size="xs"
        accessibilityState={{ expanded: !collapsed }}
        onPress={onToggle}
        accessibilityLabel={`${label}${collapsed && count ? `, ${countLabel(count, "conversation", "conversations")}` : ""}`}
        className="-ml-2 max-w-full"
      >
        <Text className="shrink" accessibilityRole="header" numberOfLines={1}>
          {label}
        </Text>
        {collapsed && count > 0 ? <Text className="font-normal tabular-nums">{count}</Text> : null}
        <Icon as={ChevronRight} className={cn(!collapsed && "rotate-90")} />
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

/**
 * A section's rows, which open and fold with the web sidebar's `CollapsibleContent` motion. The
 * rows stay clipped to the animating height, so they never draw over the next section.
 */
function SectionBody({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <Collapsible open={open}>
      <CollapsibleContent>
        <View className="gap-0.5 pb-[18px] pt-0.5">{children}</View>
      </CollapsibleContent>
    </Collapsible>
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
      variant="sidebar"
      accessibilityRole="button"
      onPress={onPress}
      className="my-0.5 w-full justify-start"
    >
      <Icon as={icon} />
      <Text className="flex-1">{label}</Text>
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
  invitationCount,
  refreshControl,
  onToggle,
  onSectionMenu,
  onNewSection,
  onRetry,
  onNew,
  onNewChannel,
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
  invitationCount: number;
  refreshControl?: ReactElement<RefreshControlProps>;
  onToggle: (key: string, collapsed: boolean) => void;
  onSectionMenu: (section: SidebarSection, index: number) => void;
  onNewSection: () => void;
  onRetry: () => void;
  onNew: () => void;
  onNewChannel: () => void;
  onBrowse: () => void;
  onManage?: () => void;
  onInvitations: () => void;
  onClose?: () => void;
}) {
  const empty = groups?.every((group) => !group.items.length);
  return (
    <View className="flex-1 bg-sidebar" testID="conversation-list">
      <View className="h-12 flex-row items-center gap-2 px-4">
        <Text className="flex-1 text-sm font-medium" accessibilityRole="header">
          Messages
        </Text>
        <View className="flex-row items-center gap-0.5">
          {groups ? (
            <Button
              variant="ghost"
              size="icon-sm"
              onPress={onNewSection}
              accessibilityLabel="New section"
            >
              <Icon as={FolderPlus} />
            </Button>
          ) : null}
          {onClose ? (
            <Button
              variant="ghost"
              size="icon-sm"
              onPress={onClose}
              accessibilityLabel="Close conversations"
            >
              <Icon as={X} />
            </Button>
          ) : null}
        </View>
      </View>
      {loading ? <LoadingRows label="Loading conversations" /> : null}
      {error && !groups ? (
        <ErrorState error={error} noun="conversations" onRetry={onRetry} />
      ) : null}
      {groups ? (
        <ScrollView contentContainerClassName="px-2 pb-8" refreshControl={refreshControl}>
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
              <SectionBody open={!collapsed.recent}>
                {recent.map((conversation) => (
                  <Row key={conversation.id} conversation={conversation} handlers={handlers} />
                ))}
              </SectionBody>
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
                        <SectionAction
                          label={`Options for ${section.name}`}
                          icon={Ellipsis}
                          onPress={() => onSectionMenu(section, index)}
                        />
                      ) : (
                        <BuiltInActions
                          kind={group.builtIn}
                          onNew={onNew}
                          onNewChannel={onNewChannel}
                          onBrowse={onBrowse}
                        />
                      )
                    }
                  />
                  {pinned ? (
                    <Row conversation={pinned} filed={!!section} handlers={handlers} />
                  ) : null}
                  <SectionBody open={!folded}>
                    {group.items.map((conversation) => (
                      <Row
                        key={conversation.id}
                        conversation={conversation}
                        filed={!!section}
                        handlers={handlers}
                      />
                    ))}
                    {!group.items.length && emptyLabel ? (
                      <Text className="px-3 py-2 text-sm text-muted-foreground">{emptyLabel}</Text>
                    ) : null}
                  </SectionBody>
                </View>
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
