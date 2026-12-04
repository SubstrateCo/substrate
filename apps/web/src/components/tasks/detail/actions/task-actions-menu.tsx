import type { Ref } from "react";

import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Archive, FolderInput, RotateCcw, Trash2 } from "lucide-react";

export function TaskActionsMenu({
  triggerRef,
  archived,
  archivePending,
  onMove,
  onArchive,
  onDelete,
}: {
  triggerRef: Ref<HTMLButtonElement>;
  /** An archived task offers Restore instead of Archive, and cannot move until it is restored. */
  archived: boolean;
  archivePending: boolean;
  onMove: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  return (
    <DropdownMenu>
      <MoreActionsTrigger triggerRef={triggerRef} />
      <DropdownMenuContent align="end">
        {!archived && (
          <DropdownMenuItem onSelect={onMove}>
            <FolderInput aria-hidden="true" />
            Move task
          </DropdownMenuItem>
        )}
        <DropdownMenuItem disabled={archivePending} onSelect={onArchive}>
          {archived ? <RotateCcw aria-hidden="true" /> : <Archive aria-hidden="true" />}
          {archived ? "Restore task" : "Archive task"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 aria-hidden="true" />
          Delete task
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
