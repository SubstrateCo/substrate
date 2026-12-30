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
    ? browsableMoveFolder(items)(folder)
    : items.every((item) => fileCapabilities(item).canManageAccess);
}

export function browsableMoveFolder(items: LibraryRecord[]) {
  const selected = new Set<string>();
  const requiredRoots = new Set<string>();
  for (const item of items) {
    selected.add(item.entityId);
    if (!fileCapabilities(item).canManageAccess) requiredRoots.add(item.accessEntityId);
  }
  return (folder: LibraryRecord) =>
    folder.entityType === "file_folder" &&
    (requiredRoots.size === 0 ||
      (requiredRoots.size === 1 && requiredRoots.has(folder.accessEntityId))) &&
    fileCapabilities(folder).canEdit &&
    !selected.has(folder.entityId) &&
    (folder.parentFolderId === null || !selected.has(folder.parentFolderId)) &&
    !folder.path?.some((ancestor) => selected.has(ancestor.entityId));
}
