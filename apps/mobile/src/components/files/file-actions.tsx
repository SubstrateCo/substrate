import { atLeast } from "@substrate/contracts/access/levels";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useState } from "react";

import { FileAccessSheet } from "./file-access-sheet";
import { FileDeleteConfirm, FileMoveSheet, FileNameSheet } from "./file-forms";
import { useFilesWrite } from "@/features/files/queries";
import { useShareFile } from "@/features/files/use-share-file";
import { errorText, newRequestId } from "@/features/records/format";
import { ActionSheet, type SheetAction } from "@/features/records/ui/sheet";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";

export type FileAction = "menu" | "rename" | "move" | "share" | "delete";

/** What the person may do to an item, from their level on it, as the web decides it. */
export function fileCapabilities(record: LibraryRecord) {
  const owner = atLeast(record.level, "owner");
  return {
    canEdit: atLeast(record.level, "edit"),
    canMove: owner,
    canDelete: owner,
    /** Sharing changes the item that holds the access, never an item that inherits it. */
    canShare: owner && record.accessEntityId === record.entityId,
  };
}

export function useFileActions() {
  const [state, setState] = useState<{ action: FileAction; record: LibraryRecord } | null>(null);
  return {
    state,
    open: (action: FileAction, record: LibraryRecord) => setState({ action, record }),
    close: () => setState(null),
  };
}

/**
 * The sheets behind a file's actions: the long-press menu, rename, move, access and delete. The
 * menu lists only what the person may do.
 */
export function FileActionSheets({
  scope,
  actions,
  onDetails,
  onOpenFolder,
  onDeleted,
}: {
  scope: QueryScope;
  actions: ReturnType<typeof useFileActions>;
  onDetails?: (record: LibraryRecord) => void;
  onOpenFolder: (folderId: string) => void;
  onDeleted?: () => void;
}) {
  const write = useFilesWrite(scope);
  const share = useShareFile(scope);
  const { state, open, close } = actions;
  if (!state) return null;
  const { action, record } = state;
  if (action === "menu") {
    const can = fileCapabilities(record);
    const items: SheetAction[] = [
      ...(onDetails ? [{ label: "Details", onPress: () => onDetails(record) }] : []),
      ...(record.entityType === "file"
        ? [
            {
              label: "Download",
              hint: "Save the file or open it in another app",
              onPress: () => {
                const feedback = captureToast();
                share.mutate(record, {
                  onError: (error) =>
                    feedback.error(errorText(error, "Couldn't download this file. Try again.")),
                });
              },
            },
          ]
        : []),
      ...(can.canEdit ? [{ label: "Rename", onPress: () => open("rename", record) }] : []),
      ...(can.canMove ? [{ label: "Move", onPress: () => open("move", record) }] : []),
      ...(can.canShare ? [{ label: "Share", onPress: () => open("share", record) }] : []),
      ...(can.canDelete
        ? [{ label: "Delete", destructive: true, onPress: () => open("delete", record) }]
        : []),
    ];
    return <ActionSheet title={record.name} actions={items} onClose={close} />;
  }
  if (action === "rename")
    return (
      <FileNameSheet
        record={record}
        pending={write.update.isPending}
        error={write.update.error}
        onClose={() => {
          write.update.reset();
          close();
        }}
        onSave={(name) =>
          write.update.mutate(
            {
              requestId: newRequestId(),
              recordId: record.entityId,
              name,
              confirmAccessChange: false,
            },
            { onSuccess: close },
          )
        }
      />
    );
  if (action === "move") return <FileMoveSheet scope={scope} record={record} onClose={close} />;
  if (action === "share")
    return (
      <FileAccessSheet scope={scope} record={record} onOpenFolder={onOpenFolder} onClose={close} />
    );
  return <FileDeleteConfirm scope={scope} record={record} onClose={close} onDeleted={onDeleted} />;
}
