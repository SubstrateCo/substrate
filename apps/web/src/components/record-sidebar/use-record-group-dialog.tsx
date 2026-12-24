import { useRef, useState } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { FolderPlus } from "lucide-react";

type GroupDialog =
  | { kind: "create"; item?: { id: string; name: string } }
  | { kind: "rename"; id: string; name: string }
  | { kind: "delete"; id: string; name: string };

export function useRecordGroupDialog() {
  const createButton = useRef<HTMLButtonElement>(null);
  const dialog = useStateDialog<GroupDialog>(createButton);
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
  const mobileAction = (
    <IconAction label="New group" ref={createButton} onClick={() => open({ kind: "create" })}>
      <FolderPlus aria-hidden="true" />
    </IconAction>
  );
  return { ...dialog, open, save, saveError, createButton, mobileAction };
}
