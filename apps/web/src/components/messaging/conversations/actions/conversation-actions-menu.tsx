import {
  notificationLevels,
  type NotificationLevel,
} from "@substrate/contracts/notifications/preferences";

import type { ReactNode } from "react";

import { hasConversationActions } from "./use-conversation-actions";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { dropdownMenuKit, type MenuKit } from "@/components/layout/actions/menu-kit";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDateTime } from "@/lib/format/date";
import { levelLabels, muteLabels, type MuteChoice, type MuteState } from "@/lib/notifications/mute";
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Crown,
  Ellipsis,
  Globe,
  LogOut,
  Trash2,
} from "lucide-react";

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
  ...props
}: ConversationActionItemsProps & {
  /** Header controls that the mobile header moves into this menu, above its own actions. */
  leading?: ReactNode;
}) {
  const { onIntent } = props;
  const own = hasConversationActions(props);
  if (!leading && !own) return null;
  return (
    <DropdownMenu onOpenChange={(open) => open && onIntent?.()}>
      <ActionTooltip label="Conversation actions">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Conversation actions"
            onPointerEnter={onIntent}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (document.querySelector('[data-slot="sheet-content"][data-state="open"]'))
            event.preventDefault();
        }}
      >
        {leading}
        {leading && own && <DropdownMenuSeparator />}
        <ConversationActionItems {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The conversation's own actions, for any menu that shows them. */
function ConversationActionItems({
  kit = dropdownMenuKit,
  leaveLabel = "Leave conversation",
  deleteLabel,
  notifications,
  onLeave,
  onTransfer,
  onDelete,
  onSharing,
  onArchive,
  archived,
}: ConversationActionItemsProps & { kit?: MenuKit }) {
  const { Item, Separator } = kit;
  return (
    <>
      {notifications && (
        <>
          <NotificationItems kit={kit} {...notifications} />
          {(onSharing || onLeave || onTransfer || onDelete || onArchive) && <Separator />}
        </>
      )}
      {onSharing && (
        <Item onSelect={onSharing}>
          <Globe />
          Share with organization
        </Item>
      )}
      {onLeave && (
        <Item onSelect={onLeave}>
          <LogOut />
          {leaveLabel}
        </Item>
      )}
      {onTransfer && (
        <Item onSelect={onTransfer}>
          <Crown />
          Change owner
        </Item>
      )}
      {onArchive && (
        <Item onSelect={onArchive}>
          {archived ? <ArchiveRestore /> : <Archive />}
          {archived ? "Restore channel" : "Archive channel"}
        </Item>
      )}
      {onDelete && (
        <>
          {(onSharing || onLeave || onTransfer) && <Separator />}
          <Item variant="destructive" onSelect={onDelete}>
            <Trash2 />
            {deleteLabel}
          </Item>
        </>
      )}
    </>
  );
}

function NotificationItems({
  kit: { Sub, SubTrigger, SubContent, RadioGroup, RadioItem, Label },
  defaultLevel: fallback,
  level,
  mute,
  pending,
  onLevel,
  onMute,
}: ConversationNotificationMenu & { kit: MenuKit }) {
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
