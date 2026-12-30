import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { getFileAccess, shareFileRecord } from "@/api/files/library";
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { filesLink } from "@/lib/navigation/record-links";
import { invalidateFileLibrary } from "@/queries/files/library";
import { queryKeys } from "@/queries/keys";

export function FileAccess({
  item,
  canShare,
  close,
}: {
  item: LibraryRecord;
  canShare: boolean;
  close: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const access = useQuery({
    queryKey: queryKeys.fileLibraryAccess(organizationId, item.entityId),
    queryFn: ({ signal }) => getFileAccess(organizationId, item.entityId, signal),
  });
  const sharing = useMutation({
    mutationFn: ({ actorId, level }: { actorId: string; level: PermissionLevel | null }) =>
      shareFileRecord(organizationId, item.entityId, actorId, level),
    onSuccess: () => invalidateFileLibrary(client, organizationId, { recordIds: [item.entityId] }),
  });
  const directAccess = item.accessEntityId === item.entityId;
  const scope = item.entityType === "file" ? item.name : `${item.name} and its contents`;
  return (
    <ShareAccessSheet
      entityId={item.accessEntityId}
      name={item.name}
      recordType={item.entityType}
      description="Choose who can open this item. Folder access also applies to all its contents."
      effect={(person, level) =>
        level
          ? `${person} will be able to ${permissionVerbs[level]} ${scope}.`
          : `${person} will lose direct access to ${scope}.`
      }
      canManage={canShare && directAccess}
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
  );
}
