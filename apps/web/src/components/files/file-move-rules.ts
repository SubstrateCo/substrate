import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import type { LibraryRecord } from "@substrate/contracts/files/library";

export function fileCapabilities(item: LibraryRecord) {
  return recordCapabilities(item.entityType, {
    level: item.level,
    archived: item.archived,
    inherited: item.accessEntityId !== item.entityId,
  });
}

export function canMoveFile(item: LibraryRecord) {
  const access = fileCapabilities(item);
  return access.canManageAccess || (access.canEdit && item.accessEntityId !== item.entityId);
}

export function topLevelMoveItems(items: LibraryRecord[]) {
  const folders = new Set(
    items.flatMap((item) => (item.entityType === "file_folder" ? [item.entityId] : [])),
  );
  return items.filter(
    (item) =>
      !(item.parentFolderId && folders.has(item.parentFolderId)) &&
      !item.path?.some((ancestor) => folders.has(ancestor.entityId)),
  );
}

/** The server checks the same boundaries again when committing the move. */
export function canMoveFilesTo(items: LibraryRecord[], folder: LibraryRecord | null) {
  if (!items.length || items.some((item) => !canMoveFile(item))) return false;
  if (items.some((item) => item.parentFolderId === (folder?.entityId ?? null))) return false;
  return folder
    ? browsableMoveFolder(items, folder)
    : items.every((item) => fileCapabilities(item).canManageAccess);
}

export function browsableMoveFolder(items: LibraryRecord[], folder: LibraryRecord) {
  return (
    folder.entityType === "file_folder" &&
    fileCapabilities(folder).canEdit &&
    items.every(
      (item) =>
        item.entityId !== folder.entityId &&
        folder.parentFolderId !== item.entityId &&
        !folder.path?.some((ancestor) => ancestor.entityId === item.entityId) &&
        (fileCapabilities(item).canManageAccess || folder.accessEntityId === item.accessEntityId),
    )
  );
}
