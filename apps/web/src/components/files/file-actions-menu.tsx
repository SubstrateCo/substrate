import { useRef } from "react";

import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { FolderInput, Trash2, UserPlus } from "lucide-react";

export function FileActionsMenu({
  onMove,
  onShare,
  onDelete,
}: {
  onMove: () => void;
  onShare?: () => void;
  onDelete: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef<(() => void) | null>(null);
  return (
    <DropdownMenu>
      <MoreActionsTrigger triggerRef={trigger} />
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const action = pending.current;
          pending.current = null;
          if (!action) return;
          event.preventDefault();
          trigger.current?.focus();
          action();
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            pending.current = onMove;
          }}
        >
          <FolderInput aria-hidden="true" />
          Move
        </DropdownMenuItem>
        {onShare && (
          <DropdownMenuItem
            onSelect={() => {
              pending.current = onShare;
            }}
          >
            <UserPlus aria-hidden="true" />
            Share
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            pending.current = onDelete;
          }}
        >
          <Trash2 aria-hidden="true" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
