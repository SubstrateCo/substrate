import { conversationName } from "@substrate/contracts/messaging/conversations";
import { canLeave } from "@substrate/contracts/messaging/permissions";
import { canHideConversation, type SidebarSection } from "@substrate/contracts/messaging/sidebar";
import { levelLabels, muteLabels, type MuteChoice } from "@substrate/contracts/notifications/mute";
import {
  notificationLevels,
  type NotificationLevel,
} from "@substrate/contracts/notifications/preferences";

import { Fragment, useRef, useState } from "react";
import { View } from "react-native";

import {
  ConversationManagementPanel,
  leavePanel,
  type ManagementPanel,
} from "../conversation/conversation-management-panels";
import {
  BottomSheet,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { messageURL } from "@/features/messaging/links";
import { useConversationNotifications } from "@/features/messaging/queries/conversations/use-conversation-notifications";
import type { Conversation } from "@/features/messaging/types";
import { errorText } from "@/features/records/format";
import { PickerSheet } from "@/features/records/ui/sheet";
import { captureToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import * as Clipboard from "expo-clipboard";
import {
  Bell,
  BellOff,
  Check,
  Crown,
  EyeOff,
  Folder,
  FolderMinus,
  FolderPlus,
  Globe,
  Link2,
  LogOut,
  Trash2,
  type LucideIcon,
} from "lucide-react-native";

const muteChoices = ["off", "1h", "8h", "24h", "forever"] as const satisfies readonly MuteChoice[];
const defaultLevel = "default";
const settingError = "We couldn't change this setting. Try again.";
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

type Item = {
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  destructive?: boolean;
  selected?: boolean;
  disabled?: boolean;
  /** The menu slides away before the action runs. */
  closes?: boolean;
};

type Sub = { kind: "level" } | { kind: "mute" } | ManagementPanel;

/**
 * A conversation row's menu, as the web row's: move it between the person's sections, copy its
 * link, hide a direct message, and the conversation's own actions. Notification settings read
 * only when the menu opens.
 */
export function ConversationRowActions({
  organizationId,
  conversation,
  viewerId,
  sections,
  sectionId,
  onMove,
  onCreateSection,
  onHide,
  onClose,
}: {
  organizationId: string;
  conversation: Conversation;
  viewerId: string;
  sections: SidebarSection[];
  /** The person's section that holds the row, or null in a built-in section. */
  sectionId: string | null;
  onMove: (sectionId: string | null) => void;
  onCreateSection: () => void;
  onHide: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  const [sub, setSub] = useState<Sub>();
  const notifications = useConversationNotifications(organizationId, conversation, true);
  const name = conversationName(conversation);
  const current = sections.find((section) => section.id === sectionId);
  const run = (action: () => void) => {
    haptic("selection");
    sheet.current?.close(action);
  };
  // A sub-sheet opens over the menu, which then closes behind it.
  const open = (next: Sub) => {
    haptic("selection");
    setSub(next);
  };
  const leaveLabel = conversation.kind === "channel" ? "Leave channel" : "Leave group";
  let deleteLabel = "Delete conversation";
  if (conversation.kind === "channel") deleteLabel = "Delete channel";
  else if (conversation.kind === "group") deleteLabel = "Delete group";
  const muted = notifications.mute !== undefined && notifications.mute.kind !== "off";

  const move: Item[] = sections.length
    ? [
        ...sections.map((section) => ({
          label: section.name,
          icon: Folder,
          selected: section.id === sectionId,
          closes: true,
          onPress: () => onMove(section.id),
        })),
        { label: "New section.", icon: FolderPlus, closes: true, onPress: onCreateSection },
      ]
    : [{ label: "Move to new section.", icon: FolderPlus, closes: true, onPress: onCreateSection }];
  const row: Item[] = [
    ...(current
      ? [
          {
            label: `Remove from ${current.name}`,
            icon: FolderMinus,
            closes: true,
            onPress: () => onMove(null),
          },
        ]
      : []),
    {
      label: "Copy link",
      icon: Link2,
      closes: true,
      onPress: () => {
        const feedback = captureToast();
        void Clipboard.setStringAsync(messageURL(organizationId, conversation.id)).then(
          () => feedback.success("Link copied"),
          () => feedback.error("Couldn't copy link"),
        );
      },
    },
    ...(canHideConversation(conversation.kind)
      ? [{ label: "Hide conversation", icon: EyeOff, closes: true, onPress: onHide }]
      : []),
  ];
  const own: Item[] = notifications.member
    ? [
        {
          label: "Notifications",
          icon: Bell,
          disabled: notifications.loading,
          onPress: () => open({ kind: "level" }),
        },
        {
          label: muted ? "Muted" : "Mute",
          icon: BellOff,
          disabled: notifications.loading,
          onPress: () => open({ kind: "mute" }),
        },
      ]
    : [];
  const manage: Item[] = [
    ...(conversation.canShare
      ? [
          {
            label: "Share with organization",
            icon: Globe,
            onPress: () => open({ kind: "sharing" }),
          },
        ]
      : []),
    ...(canLeave(conversation)
      ? [
          {
            label: leaveLabel,
            icon: LogOut,
            onPress: () => open(leavePanel(conversation, conversation.members, viewerId)),
          },
        ]
      : []),
    ...(conversation.canManage
      ? [
          {
            label: "Change owner",
            icon: Crown,
            onPress: () => open({ kind: "pick-owner", purpose: "transfer" }),
          },
        ]
      : []),
  ];
  const remove: Item[] = conversation.canDelete
    ? [
        {
          label: deleteLabel,
          icon: Trash2,
          destructive: true,
          onPress: () => open({ kind: "delete" }),
        },
      ]
    : [];
  const groups = [row, own, manage, remove].filter((group) => group.length);

  const fail = (error: Error) => captureToast().error(errorText(error, settingError));
  return (
    <>
      <BottomSheet ref={sheet} onClose={onClose} testID="conversation-row-actions">
        <BottomSheetHeader className="pb-1">
          <BottomSheetTitle numberOfLines={1}>{name}</BottomSheetTitle>
        </BottomSheetHeader>
        <BottomSheetScrollView className="shrink" contentContainerClassName="px-2 pb-2">
          {[move, ...groups].map((group, index) => (
            <Fragment key={group[0]!.label}>
              {index ? (
                <View className="my-1 h-px bg-border" />
              ) : (
                <Text className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">
                  Move to
                </Text>
              )}
              {group.map((item) => (
                <MenuItem
                  key={item.label}
                  {...item}
                  onPress={() => (item.closes ? run(item.onPress) : item.onPress())}
                />
              ))}
            </Fragment>
          ))}
        </BottomSheetScrollView>
      </BottomSheet>
      {sub?.kind === "level" ? (
        <PickerSheet<NotificationLevel | typeof defaultLevel>
          title="Notifications"
          value={notifications.level ?? defaultLevel}
          choices={[
            {
              value: defaultLevel,
              label: `Default (${levelLabels[notifications.defaultLevel]})`,
            },
            ...notificationLevels.map((level) => ({ value: level, label: levelLabels[level] })),
          ]}
          onSelect={(value) => notifications.setLevel(value === defaultLevel ? null : value, fail)}
          onClose={() => setSub(undefined)}
        />
      ) : null}
      {sub?.kind === "mute" ? (
        <PickerSheet<MuteChoice>
          title={
            notifications.mute?.kind === "until"
              ? `Muted until ${dateTime.format(new Date(notifications.mute.until))}`
              : "Mute"
          }
          value={notifications.mute?.kind === "until" ? undefined : notifications.mute?.kind}
          choices={muteChoices.map((choice) => ({ value: choice, label: muteLabels[choice] }))}
          onSelect={(choice) => notifications.setMute(choice, fail)}
          onClose={() => setSub(undefined)}
        />
      ) : null}
      {sub && sub.kind !== "level" && sub.kind !== "mute" ? (
        <ConversationManagementPanel
          organizationId={organizationId}
          conversation={conversation}
          viewerId={viewerId}
          panel={sub}
          onPanel={setSub}
          onClose={() => {
            setSub(undefined);
            sheet.current?.close();
          }}
        />
      ) : null}
    </>
  );
}

function MenuItem({ label, icon, onPress, destructive, selected, disabled }: Item) {
  return (
    <Button
      variant="ghost"
      pressScale={false}
      disabled={disabled}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      className="min-h-12 justify-start gap-3 px-3"
    >
      <Icon
        as={icon}
        className={cn("size-4", destructive ? "text-destructive" : "text-muted-foreground")}
      />
      <Text
        className={cn("flex-1 text-[15px] font-normal", destructive && "text-destructive")}
        numberOfLines={1}
      >
        {label}
      </Text>
      {selected ? <Icon as={Check} className="size-4 text-primary" /> : null}
    </Button>
  );
}
