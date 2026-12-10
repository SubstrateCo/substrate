import { conversationName } from "@substrate/contracts/messaging/conversations";
import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import type { ReactElement, ReactNode } from "react";

import { useAfterClose } from "./use-after-close";
import { SidebarWorkMenu } from "@/components/agent-work/conversation/sidebar-work-menu";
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
import type { Conversation } from "@/lib/messaging/conversations";
import { Ellipsis, EyeOff, Folder, FolderInput, FolderMinus, FolderPlus } from "lucide-react";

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
  onCreate: () => void;
  /** Set when the person can hide this conversation from their sidebar. */
  onHide?: () => void;
};

/**
 * A sidebar row's menu: move it between the person's sections, hide it, and the
 * sidebar-only actions. Conversation settings remain in the header. A right-click opens it at the
 * pointer; the row's button opens it below the button, inside the sidebar.
 */
export function ConversationRowActions({
  renderRow,
  ...menu
}: RowMenu & {
  /** The row, given the menu button to place in it. */
  renderRow: (menuButton: ReactNode) => ReactElement;
}) {
  const context = useAfterClose();
  const dropdown = useAfterClose();
  const name = conversationName(menu.conversation);
  const content = (kit: MenuKit, later: (action: () => void) => void) => (
    <RowMenuItems kit={kit} later={later} {...menu} />
  );
  const button = (
    <DropdownMenu>
      <ActionTooltip label="More options">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            className={smallAction}
            aria-label={`More options for ${name}`}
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
    <ContextMenu>
      <ContextMenuTrigger asChild>{renderRow(button)}</ContextMenuTrigger>
      <ContextMenuContent onCloseAutoFocus={context.onCloseAutoFocus}>
        {content(contextMenuKit, context.later)}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function RowMenuItems({
  conversation,
  kit,
  later,
  sections,
  sectionId,
  onMove,
  onCreate,
  onHide,
}: RowMenu & {
  kit: MenuKit;
  /** Runs a choice once the menu has closed, for one that opens a dialog. */
  later: (action: () => void) => void;
}) {
  const { userId } = useWorkspaceScope();
  const agent =
    conversation.kind === "agent_dm"
      ? conversation.members.find(
          (member) => member.type === "agent" && member.ownerUserId === userId,
        )
      : undefined;
  const { Item, Label, Separator, RadioGroup, RadioItem, Sub, SubTrigger, SubContent } = kit;
  const current = sections.find((section) => section.id === sectionId);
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
      {agent?.agentId && <SidebarWorkMenu agentId={agent.agentId} kit={kit} />}
      {move}
      {current && (
        <Item onSelect={() => onMove(null)}>
          <FolderMinus aria-hidden="true" />
          <span className="truncate">Remove from {current.name}</span>
        </Item>
      )}
      {onHide && (
        <>
          <Separator />
          <Item onSelect={onHide}>
            <EyeOff aria-hidden="true" />
            Hide conversation
          </Item>
        </>
      )}
    </>
  );
}
