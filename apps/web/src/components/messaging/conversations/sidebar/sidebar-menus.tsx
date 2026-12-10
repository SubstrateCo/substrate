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
import { Archive, Ellipsis, Plus, Pencil, Trash2 } from "lucide-react";

// Section tools stay small beside a label, but a finger needs a larger target.
const smallAction = "pointer-coarse:size-9 [&_svg:not([class*='size-'])]:size-3.5";

export function SectionHeaderMenu({
  section,
  onCreateChannel,
  onRename,
  onDelete,
}: {
  section: SidebarSection;
  onCreateChannel: () => void;
  onRename: () => void;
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
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => later(onDelete)}>
          <Trash2 aria-hidden="true" />
          Delete section…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NewConversationAction({ onCreate }: { onCreate: () => void }) {
  return (
    <IconAction label="Create channel or section" onClick={onCreate}>
      <Plus aria-hidden="true" />
    </IconAction>
  );
}

export function MessagesSidebarMenu({ onArchived }: { onArchived: () => void }) {
  return (
    <DropdownMenu>
      <ActionTooltip label="Messages options">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label="Messages options">
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </ActionTooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onArchived}>
          <Archive />
          Archived channels
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
