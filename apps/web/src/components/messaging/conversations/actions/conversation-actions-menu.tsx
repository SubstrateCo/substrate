import {
  notificationLevels,
  type NotificationLevel,
} from "@substrate/contracts/notifications/preferences";

import { Fragment, type ReactNode } from "react";

import { dropdownMenuKit } from "@/components/layout/actions/menu-kit";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { formatDateTime } from "@/lib/format/date";
import { levelLabels, muteLabels, type MuteChoice, type MuteState } from "@/lib/notifications/mute";
import { Archive, ArchiveRestore, Bell, BellOff, Crown, Globe, LogOut, Trash2 } from "lucide-react";

const muteChoices = ["off", "1h", "8h", "24h", "forever"] as const satisfies readonly MuteChoice[];
const defaultLevel = "default";

type ConversationNotificationMenu = {
  defaultLevel: NotificationLevel;
  level: NotificationLevel | null | undefined;
  mute: MuteState | undefined;
  pending: boolean;
  onLevel: (level: NotificationLevel | null) => void;
  onMute: (choice: MuteChoice) => void;
};

export type ConversationActionItemsProps = {
  onIntent?: () => void;
  leaveLabel?: string;
  deleteLabel: string;
  notifications?: ConversationNotificationMenu;
  onLeave?: () => void;
  onTransfer?: () => void;
  onDelete?: () => void;
  onSharing?: () => void;
  onArchive?: () => void;
  archived?: boolean;
};

export function ConversationActionsMenu({
  leading,
  onIntent,
  leaveLabel = "Leave conversation",
  deleteLabel,
  notifications,
  onLeave,
  onTransfer,
  onDelete,
  onSharing,
  onArchive,
  archived,
}: ConversationActionItemsProps & {
  /** Header controls that the mobile header moves into this menu, above its own actions. */
  leading?: ReactNode;
}) {
  const { Item, Separator } = dropdownMenuKit;
  const management = onSharing || onLeave || onTransfer;
  const actions = management || onDelete || onArchive;
  const own = notifications || actions;
  const items = [
    { onSelect: onSharing, icon: Globe, label: "Share with organization" },
    { onSelect: onLeave, icon: LogOut, label: leaveLabel },
    { onSelect: onTransfer, icon: Crown, label: "Change owner" },
    {
      onSelect: onArchive,
      icon: archived ? ArchiveRestore : Archive,
      label: archived ? "Restore channel" : "Archive channel",
    },
    { onSelect: onDelete, icon: Trash2, label: deleteLabel, destructive: true },
  ];
  if (!leading && !own) return null;
  return (
    <DropdownMenu onOpenChange={(open) => open && onIntent?.()}>
      <MoreActionsTrigger label="Conversation actions" onPointerEnter={onIntent} />
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (document.querySelector('[data-slot="sheet-content"][data-state="open"]'))
            event.preventDefault();
        }}
      >
        {leading}
        {leading && own && <Separator />}
        {notifications && <NotificationItems {...notifications} />}
        {notifications && actions && <Separator />}
        {items.map(({ onSelect, icon: Icon, label, destructive }) =>
          onSelect ? (
            <Fragment key={label}>
              {destructive && management && <Separator />}
              <Item variant={destructive ? "destructive" : "default"} onSelect={onSelect}>
                <Icon />
                {label}
              </Item>
            </Fragment>
          ) : null,
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NotificationItems({
  defaultLevel: fallback,
  level,
  mute,
  pending,
  onLevel,
  onMute,
}: ConversationNotificationMenu) {
  const { Sub, SubTrigger, SubContent, RadioGroup, RadioItem, Label } = dropdownMenuKit;
  const loading = level === undefined || mute === undefined;
  const muted = mute !== undefined && mute.kind !== "off";
  return (
    <>
      <Sub>
        <SubTrigger disabled={loading}>
          <Bell />
          Notifications
        </SubTrigger>
        <SubContent>
          <RadioGroup
            value={level ?? defaultLevel}
            onValueChange={(value) => {
              if (value === defaultLevel) return onLevel(null);
              const next = notificationLevels.find((option) => option === value);
              if (next) onLevel(next);
            }}
          >
            <RadioItem value={defaultLevel} disabled={pending}>
              Default ({levelLabels[fallback]})
            </RadioItem>
            {notificationLevels.map((option) => (
              <RadioItem key={option} value={option} disabled={pending}>
                {levelLabels[option]}
              </RadioItem>
            ))}
          </RadioGroup>
        </SubContent>
      </Sub>
      <Sub>
        <SubTrigger disabled={loading}>
          <BellOff />
          {muted ? "Muted" : "Mute"}
        </SubTrigger>
        <SubContent>
          {mute?.kind === "until" && <Label>Muted until {formatDateTime(mute.until)}</Label>}
          <RadioGroup
            value={mute?.kind === "until" ? "" : (mute?.kind ?? "")}
            onValueChange={(value) => {
              const choice = muteChoices.find((option) => option === value);
              if (choice) onMute(choice);
            }}
          >
            {muteChoices.map((choice) => (
              <RadioItem key={choice} value={choice} disabled={pending}>
                {muteLabels[choice]}
              </RadioItem>
            ))}
          </RadioGroup>
        </SubContent>
      </Sub>
    </>
  );
}
