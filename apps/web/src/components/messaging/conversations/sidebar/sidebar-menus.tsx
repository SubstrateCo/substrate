import type { SidebarSection } from "@substrate/contracts/messaging/sidebar";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { useAfterClose } from "@/components/messaging/use-after-close";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Archive, Plus, Pencil, Trash2 } from "lucide-react";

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
      <MoreActionsTrigger
        label="Section options"
        size="icon-xs"
        aria-label={`Options for ${section.name}`}
      />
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
      <MoreActionsTrigger label="Messages options" />
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onArchived}>
          <Archive />
          Archived channels
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
