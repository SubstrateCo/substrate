import { fileNameFormSchema, type LibraryRecord } from "@substrate/contracts/files/library";

import { useState } from "react";

import { FileAccess } from "./file-access";
import { FileMoveDialog } from "./file-move-dialog";
import { canMoveFile, fileCapabilities } from "./file-move-rules";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useFileLibraryMutations } from "@/queries/files/library";

type FileAction = "rename" | "move" | "delete" | "share";

/** Used by both the detail header and collection menus so action behavior stays identical. */
export function useFileActions(item: LibraryRecord) {
  const { organizationId } = useWorkspaceScope();
  const [dialog, setDialog] = useState<FileAction | null>(null);
  const mutations = useFileLibraryMutations(organizationId);
  const capabilities = fileCapabilities(item);
  const close = () => setDialog(null);
  const open = (action: FileAction) => {
    mutations.update.reset();
    mutations.remove.reset();
    setDialog(action);
  };
  const dialogs = (
    <>
      {dialog === "rename" && capabilities.canEdit && (
        <NameDialog
          title="Rename"
          saveLabel="Save"
          field={{ id: "file-name", label: "Name", maxLength: 255, autoFocus: true }}
          schema={fileNameFormSchema}
          name={item.name}
          requireName
          pending={mutations.update.isPending}
          error={mutations.update.error}
          onClose={close}
          onSave={async (name) => {
            await mutations.update.mutateAsync({
              requestId: crypto.randomUUID(),
              recordId: item.entityId,
              name,
              confirmAccessChange: false,
            });
            close();
          }}
        />
      )}
      {dialog === "move" && canMoveFile(item) && (
        <FileMoveDialog items={[item]} onClose={close} onMoved={() => {}} />
      )}
      {dialog === "delete" && capabilities.canDelete && (
        <ConfirmDialog
          title={`Delete ${item.name}?`}
          description="This removes the item from Files. Files already attached to other records remain there. Folders must be empty."
          confirmLabel="Delete item"
          destructive
          pending={mutations.remove.isPending}
          error={mutations.remove.error}
          onClose={close}
          onConfirm={() =>
            void mutations.remove
              .mutateAsync(item.entityId)
              .then(close)
              .catch(() => {})
          }
        />
      )}
      {dialog === "share" && (
        <FileAccess item={item} canShare={capabilities.canShare} close={close} />
      )}
    </>
  );
  return { open, dialogs, ...capabilities };
}
