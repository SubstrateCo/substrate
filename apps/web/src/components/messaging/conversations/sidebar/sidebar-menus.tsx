import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import { useAfterClose } from "./use-after-close";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ArrowDown, ArrowUp, Ellipsis, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";

// Section tools stay small beside a label, but a finger needs a larger target.
const smallAction = "pointer-coarse:size-9 [&_svg:not([class*='size-'])]:size-3.5";

export function SectionHeaderMenu({
  section,
  first,
  last,
  onCreateChannel,
  onRename,
  onMoveUp,
  onMoveDown,
  onDelete,
}: {
  section: SidebarSection;
  first: boolean;
  last: boolean;
  onCreateChannel: () => void;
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
        <DropdownMenuItem onSelect={() => later(onCreateChannel)}>
          <Plus aria-hidden="true" />
          New channel…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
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
