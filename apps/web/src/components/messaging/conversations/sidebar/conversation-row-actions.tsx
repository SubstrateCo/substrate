import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import type { ReactElement, ReactNode } from "react";

import { ConversationActionItems } from "../actions/conversation-actions-menu";
import {
  hasConversationActions,
  useConversationActions,
} from "../actions/use-conversation-actions";
import { useAfterClose } from "./use-after-close";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import {
  contextMenuKit,
  dropdownMenuKit,
  type MenuKit,
} from "@/components/layout/actions/menu-kit";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useRecordUrl } from "@/hooks/use-record-url";
import type { Conversation } from "@/lib/messaging/conversations";
import { messageLink } from "@/lib/navigation/record-links";
import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  EyeOff,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  Link2,
} from "lucide-react";
import { toast } from "sonner";

// A small button beside the row, but a finger needs a larger target.
const smallAction = "pointer-coarse:size-9 [&_svg:not([class*='size-'])]:size-3.5";
/** Beyond this many sections, Move to folds into a submenu so the menu stays short. */
const inlineSections = 8;

type RowMenu = {
  conversation: Conversation;
  sections: SidebarSection[];
  /** The person's section that holds the row, or null in a built-in section. */
  sectionId: string | null;
  onMove: (sectionId: string | null) => void;
  /** Set when the row can move one place up in its section. */
  onMoveUp?: () => void;
  /** Set when the row can move one place down in its section. */
  onMoveDown?: () => void;
  onCreate: () => void;
  /** Set when the person can hide this conversation from their sidebar. */
  onHide?: () => void;
};

/**
 * A sidebar row's menu: move it between the person's sections, copy its link, and the
 * conversation's own actions, which the header menu also has. A right-click opens it at the
 * pointer; the row's button opens it below the button, inside the sidebar.
 */
export function ConversationRowActions({
  renderRow,
  onRemoved,
  ...menu
}: RowMenu & {
  /** The row, given the menu button to place in it. */
  renderRow: (menuButton: ReactNode) => ReactElement;
  onRemoved: () => Promise<void> | void;
}) {
  const { items, dialogs } = useConversationActions(menu.conversation, onRemoved);
  const context = useAfterClose();
  const dropdown = useAfterClose();
  const name = conversationName(menu.conversation);
  const content = (kit: MenuKit, later: (action: () => void) => void) => (
    <RowMenuItems kit={kit} later={later} {...menu}>
      {hasConversationActions(items) && (
        <>
          <kit.Separator />
          <ConversationActionItems kit={kit} {...items} />
        </>
      )}
    </RowMenuItems>
  );
  const button = (
    <DropdownMenu onOpenChange={(open) => open && items.onIntent?.()}>
      <ActionTooltip label="More options">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            className={smallAction}
            aria-label={`More options for ${name}`}
            onPointerEnter={items.onIntent}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent side="bottom" align="end" onCloseAutoFocus={dropdown.onCloseAutoFocus}>
        {content(dropdownMenuKit, dropdown.later)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <>
      <ContextMenu onOpenChange={(open) => open && items.onIntent?.()}>
        <ContextMenuTrigger asChild>{renderRow(button)}</ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={context.onCloseAutoFocus}>
          {content(contextMenuKit, context.later)}
        </ContextMenuContent>
      </ContextMenu>
      {dialogs}
    </>
  );
}

function RowMenuItems({
  kit,
  later,
  conversation,
  sections,
  sectionId,
  onMove,
  onMoveUp,
  onMoveDown,
  onCreate,
  onHide,
  children,
}: RowMenu & {
  kit: MenuKit;
  /** Runs a choice once the menu has closed, for one that opens a dialog. */
  later: (action: () => void) => void;
  children: ReactNode;
}) {
  const { Item, Label, Separator, RadioGroup, RadioItem, Sub, SubTrigger, SubContent } = kit;
  const { organizationId } = useWorkspaceScope();
  const recordUrl = useRecordUrl();
  const current = sections.find((section) => section.id === sectionId);
  const copyLink = () =>
    navigator.clipboard
      .writeText(recordUrl(messageLink(organizationId, conversation.id)))
      .then(() => toast.success("Link copied"))
      .catch(() => toast.error("Couldn't copy link"));
  const choices = (
    <>
      <RadioGroup value={current?.id ?? ""} onValueChange={(id) => onMove(id)}>
        {sections.map((section) => (
          <RadioItem key={section.id} value={section.id}>
            <Folder aria-hidden="true" />
            <span className="truncate">{section.name}</span>
          </RadioItem>
        ))}
      </RadioGroup>
      <Item onSelect={() => later(onCreate)}>
        <FolderPlus aria-hidden="true" />
        New section…
      </Item>
    </>
  );
  let move: ReactNode;
  if (!sections.length)
    move = (
      <Item onSelect={() => later(onCreate)}>
        <FolderPlus aria-hidden="true" />
        Move to new section…
      </Item>
    );
  else if (sections.length > inlineSections)
    move = (
      <Sub>
        <SubTrigger>
          <FolderInput aria-hidden="true" />
          Move to
        </SubTrigger>
        <SubContent>{choices}</SubContent>
      </Sub>
    );
  else
    move = (
      <>
        <Label>Move to</Label>
        {choices}
      </>
    );
  return (
    <>
      {move}
      {current && (
        <Item onSelect={() => onMove(null)}>
          <FolderMinus aria-hidden="true" />
          <span className="truncate">Remove from {current.name}</span>
        </Item>
      )}
      {(onMoveUp || onMoveDown) && (
        <>
          <Separator />
          <Item disabled={!onMoveUp} onSelect={onMoveUp}>
            <ArrowUp aria-hidden="true" />
            Move up
          </Item>
          <Item disabled={!onMoveDown} onSelect={onMoveDown}>
            <ArrowDown aria-hidden="true" />
            Move down
          </Item>
        </>
      )}
      <Separator />
      <Item onSelect={() => void copyLink()}>
        <Link2 aria-hidden="true" />
        Copy link
      </Item>
      {onHide && (
        <Item onSelect={onHide}>
          <EyeOff aria-hidden="true" />
          Hide conversation
        </Item>
      )}
      {children}
    </>
  );
}
