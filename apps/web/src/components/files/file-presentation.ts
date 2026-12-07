import type { LibraryRecord } from "@substrate/contracts/files/library";
import { fileIconKind } from "@substrate/contracts/files/presentation";

import { filesLink, recordLink } from "@/lib/navigation/record-links";
import { File, FileText, Folder, Image } from "lucide-react";

/** A folder opens in Files; a file opens its details. */
export const fileLink = (organizationId: string, item: LibraryRecord) =>
  item.entityType === "file_folder"
    ? filesLink(organizationId, item.entityId)
    : recordLink(organizationId, item);

const icons = { folder: Folder, image: Image, text: FileText, file: File } as const;
export function fileIcon(record: LibraryRecord) {
  return icons[fileIconKind(record)];
}
