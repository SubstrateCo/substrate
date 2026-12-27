import type { LibraryRecord, ListLibrary } from "@substrate/contracts/files/library";

export type FilesNavigationProps = {
  organizationId: string;
  folder?: LibraryRecord;
  view: ListLibrary["view"];
};

export function filesNavigationSearch(
  organizationId: string,
  view: ListLibrary["view"],
  folderId?: string,
) {
  return { workspaceId: organizationId, view, folderId };
}

export function folderAncestors(folder?: LibraryRecord) {
  return folder?.path ?? [];
}
