import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import { useRef } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  FolderInput,
  FolderMinus,
  FolderPlus,
  Pencil,
  Trash2,
} from "lucide-react";

// Section tools stay small beside a label, but a finger needs a larger target.
const smallAction = "pointer-coarse:size-9 [&_svg:not([class*='size-'])]:size-3.5";

/**
 * Runs a choice after the menu has closed and returned focus, so a dialog it opens keeps focus
 * and gives it back to the menu button when it closes.
 */
function useAfterClose() {
  const pending = useRef<(() => void) | null>(null);
  return {
    later: (action: () => void) => {
      pending.current = action;
    },
    onCloseAutoFocus: (event: Event) => {
      const action = pending.current;
      pending.current = null;
      if (!action) return;
      event.preventDefault();
      action();
    },
  };
}

export function ConversationRowMenu({
  name,
  sections,
  sectionId,
  open,
  onOpenChange,
  onMove,
  onCreate,
}: {
  name: string;
  sections: SidebarSection[];
  sectionId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMove: (sectionId: string | null) => void;
  onCreate: () => void;
}) {
  const current = sections.find((section) => section.id === sectionId);
  const { later, onCloseAutoFocus } = useAfterClose();
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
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
      <DropdownMenuContent align="start" side="right" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <FolderInput aria-hidden="true" />
            Move to
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {sections.length > 0 && (
              <>
                <DropdownMenuLabel>Your sections</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={current?.id ?? ""}
                  onValueChange={(id) => onMove(id)}
                >
                  {sections.map((section) => (
                    <DropdownMenuRadioItem key={section.id} value={section.id}>
                      <span className="truncate">{section.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem onSelect={() => later(onCreate)}>
              <FolderPlus aria-hidden="true" />
              New section…
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {current && (
          <DropdownMenuItem onSelect={() => onMove(null)}>
            <FolderMinus aria-hidden="true" />
            <span className="truncate">Remove from {current.name}</span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SectionHeaderMenu({
  section,
  first,
  last,
  onRename,
  onMoveUp,
  onMoveDown,
  onDelete,
}: {
  section: SidebarSection;
  first: boolean;
  last: boolean;
  onRename: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
}) {
  const { later, onCloseAutoFocus } = useAfterClose();
  return (
    <DropdownMenu>
      <ActionTooltip label="Section options">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            className={smallAction}
            aria-label={`Options for ${section.name}`}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuItem onSelect={() => later(onRename)}>
          <Pencil aria-hidden="true" />
          Rename section…
        </DropdownMenuItem>
        <DropdownMenuItem disabled={first} onSelect={onMoveUp}>
          <ArrowUp aria-hidden="true" />
          Move section up
        </DropdownMenuItem>
        <DropdownMenuItem disabled={last} onSelect={onMoveDown}>
          <ArrowDown aria-hidden="true" />
          Move section down
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => later(onDelete)}>
          <Trash2 aria-hidden="true" />
          Delete section…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NewSectionAction({ onCreate }: { onCreate: () => void }) {
  return (
    <IconAction label="New section" onClick={onCreate}>
      <FolderPlus aria-hidden="true" />
    </IconAction>
  );
}
