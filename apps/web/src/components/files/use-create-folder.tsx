import { fileNameFormSchema } from "@substrate/contracts/files/library";

import { useState } from "react";

import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import type { useFileLibraryMutations } from "@/queries/files/library";

export function useCreateFolder(
  create: ReturnType<typeof useFileLibraryMutations>["create"],
  parentFolderId: string | null,
  onCreated: (id: string) => void | Promise<void>,
) {
  const [creating, setCreating] = useState(false);
  const close = () => setCreating(false);
  return {
    open: () => {
      create.reset();
      setCreating(true);
    },
    dialog: creating && (
      <NameDialog
        title="New folder"
        saveLabel="Create folder"
        field={{ id: "file-name", label: "Name", maxLength: 255, autoFocus: true }}
        schema={fileNameFormSchema}
        requireName
        pending={create.isPending}
        error={create.error}
        onClose={close}
        onSave={async (name) => {
          const created = await create.mutateAsync({
            requestId: crypto.randomUUID(),
            name,
            parentFolderId,
          });
          close();
          await onCreated(created.entityId);
        }}
      />
    ),
  };
}
