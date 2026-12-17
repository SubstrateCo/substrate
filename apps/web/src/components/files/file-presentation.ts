import { filePreviewKind, type LibraryRecord } from "@substrate/contracts/files/library";
import { imagePreviewType, videoContentType } from "@substrate/contracts/files/media";

import { filesLink, recordLink } from "@/lib/navigation/record-links";
import { File, FileText, FileVideo, Folder, Image } from "lucide-react";

/** A folder opens in Files; a file opens its details. */
export const fileLink = (organizationId: string, item: LibraryRecord) =>
  item.entityType === "file_folder"
    ? filesLink(organizationId, item.entityId)
    : recordLink(organizationId, item);

export function fileSize(size: number | null) {
  if (size === null) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} KiB`;
  return `${(size / 1024 / 1024).toFixed(1)} MiB`;
}
export function fileIcon(record: LibraryRecord) {
  if (record.entityType === "file_folder") return Folder;
  if (videoContentType(record.contentType, record.name)) return FileVideo;
  if (record.contentType?.startsWith("image/") || hasThumbnail(record)) return Image;
  return record.contentType?.startsWith("text/") ? FileText : File;
}

/** The image types the server can render as a preview. */
export function hasThumbnail(record: LibraryRecord) {
  return (
    record.entityType === "file" && filePreviewKind(record.contentType, record.name) === "image"
  );
}

const mediaLabels = {
  "text/plain": "Text",
  "text/markdown": "Markdown",
  "text/csv": "CSV",
  "application/pdf": "PDF",
  "application/json": "JSON",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
  "image/gif": "GIF",
} as const;
export function fileType(record: LibraryRecord) {
  if (record.entityType === "file_folder") return "Folder";
  if (videoContentType(record.contentType, record.name)) return "Video";
  const type = imagePreviewType(record.contentType, record.name) ?? record.contentType ?? "";
  // SAFETY: the own-property check proves that type names one of the known media types.
  return Object.hasOwn(mediaLabels, type) ? mediaLabels[type as keyof typeof mediaLabels] : "File";
}
