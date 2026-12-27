import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";
import { fileNameFormSchema, type LibraryRecord } from "@substrate/contracts/files/library";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { FileMoveDialog } from "./file-move-dialog";
import { canMoveFile, fileCapabilities } from "./file-move-rules";
import { getFileAccess, shareFileRecord } from "@/api/files/library";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { filesLink } from "@/lib/navigation/record-links";
import { invalidateFileLibrary, useFileLibraryMutations } from "@/queries/files/library";
import { queryKeys } from "@/queries/keys";

type FileAction = "rename" | "move" | "delete" | "share";

/** Used by both the detail header and collection menus so action behavior stays identical. */
export function useFileActions(item: LibraryRecord) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const [dialog, setDialog] = useState<FileAction | null>(null);
  const mutations = useFileLibraryMutations(organizationId);
  const access = useQuery({
    queryKey: queryKeys.fileLibraryAccess(organizationId, item.entityId),
    queryFn: ({ signal }) => getFileAccess(organizationId, item.entityId, signal),
    enabled: dialog === "share",
  });
  const sharing = useMutation({
    mutationFn: ({ actorId, level }: { actorId: string; level: PermissionLevel | null }) =>
      shareFileRecord(organizationId, item.entityId, actorId, level),
    onSuccess: () => invalidateFileLibrary(client, organizationId, { recordIds: [item.entityId] }),
  });
  const capabilities = fileCapabilities(item);
  const close = () => setDialog(null);
  const open = (action: FileAction) => {
    mutations.update.reset();
    mutations.remove.reset();
    sharing.reset();
    setDialog(action);
  };
  const directAccess = item.accessEntityId === item.entityId;
  const scope = item.entityType === "file" ? item.name : `${item.name} and its contents`;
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
        <ShareAccessSheet
          name={item.name}
          recordType={item.entityType}
          description="Choose who can open this item. Folder access also applies to all its contents."
          effect={(person, level) =>
            level
              ? `${person} will be able to ${permissionVerbs[level]} ${scope}.`
              : `${person} will lose direct access to ${scope}.`
          }
          canManage={capabilities.canShare}
          accessNote={
            directAccess ? (
              "Direct access · These people’s agents use the same access."
            ) : (
              <Link
                {...filesLink(organizationId, item.accessEntityId)}
                onClick={close}
                className="underline underline-offset-4"
              >
                Inherited from top-level folder · Open folder to manage access
              </Link>
            )
          }
          loading={access.isPending}
          loadError={access.error}
          onRetry={() => void access.refetch()}
          people={access.data?.people ?? []}
          members={access.data?.members ?? []}
          pending={sharing.isPending}
          onSave={async (actorId, level) => {
            await sharing.mutateAsync({ actorId, level });
          }}
          onClose={close}
        />
      )}
    </>
  );
  return { open, dialogs, ...capabilities };
}
