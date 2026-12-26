import { useRef, useState } from "react";

import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { FolderPlus } from "lucide-react";

type GroupDialog =
  | { kind: "create"; item?: { id: string; name: string } }
  | { kind: "rename"; id: string; name: string }
  | { kind: "delete"; id: string; name: string };

export function useRecordGroupDialog() {
  const createButton = useRef<HTMLButtonElement>(null);
  const dialog = useStateDialog<GroupDialog>(createButton);
  const menu = useAfterClose();
  const [saveError, setSaveError] = useState<Error | null>(null);
  const open = (value: GroupDialog) => {
    setSaveError(null);
    dialog.open(value, document.activeElement);
  };
  const save = async (action: () => Promise<void>) => {
    setSaveError(null);
    try {
      await action();
      dialog.close();
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause : new Error("Could not save this group."));
    }
  };
  const headerAction = (
    <DropdownMenu>
      <MoreActionsTrigger label="Sidebar options" triggerRef={createButton} />
      <DropdownMenuContent align="end" onCloseAutoFocus={menu.onCloseAutoFocus}>
        <DropdownMenuItem onSelect={() => menu.later(() => open({ kind: "create" }))}>
          <FolderPlus aria-hidden="true" />
          New group…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return { ...dialog, open, save, saveError, headerAction };
}
