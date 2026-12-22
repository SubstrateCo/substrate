import { conversationName } from "@substrate/contracts/messaging/conversations";
import { canHideConversation } from "@substrate/contracts/messaging/sidebar";

import { useNavigate } from "@tanstack/react-router";

import type { ReactElement, ReactNode } from "react";

import type { SidebarOrganizer } from "./conversation-sidebar";
import { SidebarWorkMenu } from "@/components/agent-work/conversation/sidebar-work-menu";
import {
  contextMenuKit,
  dropdownMenuKit,
  type MenuKit,
} from "@/components/layout/actions/menu-kit";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent } from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import type { Conversation } from "@/lib/messaging/conversations";
import { assistantLink } from "@/lib/navigation/record-links";
import { EyeOff, Folder, FolderInput, FolderMinus, FolderPlus, Settings } from "lucide-react";

/** Beyond this many sections, Move to folds into a submenu so the menu stays short. */
const inlineSections = 8;

type RowMenu = {
  conversation: Conversation;
  organizer: SidebarOrganizer;
  /** The person's section that holds the row, or null in a built-in section. */
  sectionId: string | null;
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
      <MoreActionsTrigger
        label="More options"
        size="icon-xs"
        aria-label={`More options for ${name}`}
      />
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
  organizer,
  sectionId,
}: RowMenu & {
  kit: MenuKit;
  /** Runs a choice once the menu has closed, for one that opens a dialog. */
  later: (action: () => void) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const { sections } = organizer;
  const onMove = (id: string | null) => organizer.onMove(conversation.id, id);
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
      {sections.length > 0 && (
        <RadioGroup value={current?.id ?? ""} onValueChange={onMove}>
          {sections.map((section) => (
            <RadioItem key={section.id} value={section.id}>
              <Folder aria-hidden="true" />
              <span className="truncate">{section.name}</span>
            </RadioItem>
          ))}
        </RadioGroup>
      )}
      <Item onSelect={() => later(() => organizer.onCreate(conversation))}>
        <FolderPlus aria-hidden="true" />
        {sections.length ? "New section…" : "Move to new section…"}
      </Item>
    </>
  );
  return (
    <>
      {agent?.agentId &&
        (agent.provider ? (
          <>
            <Item
              onSelect={() =>
                void navigate(
                  assistantLink(organizationId, agent.agentId!, { settings: "overview" }),
                )
              }
            >
              <Settings aria-hidden="true" /> Assistant settings
            </Item>
            <Separator />
          </>
        ) : (
          <SidebarWorkMenu agentId={agent.agentId} kit={kit} />
        ))}
      {sections.length > inlineSections ? (
        <Sub>
          <SubTrigger>
            <FolderInput aria-hidden="true" />
            Move to
          </SubTrigger>
          <SubContent>{choices}</SubContent>
        </Sub>
      ) : (
        <>
          {sections.length > 0 && <Label>Move to</Label>}
          {choices}
        </>
      )}
      {current && (
        <Item onSelect={() => onMove(null)}>
          <FolderMinus aria-hidden="true" />
          <span className="truncate">Remove from {current.name}</span>
        </Item>
      )}
      {canHideConversation(conversation.kind) && (
        <>
          <Separator />
          <Item onSelect={() => organizer.onHide(conversation)}>
            <EyeOff aria-hidden="true" />
            Hide conversation
          </Item>
        </>
      )}
    </>
  );
}
