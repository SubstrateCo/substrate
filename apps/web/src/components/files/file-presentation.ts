import type { LibraryRecord } from "@substrate/contracts/files/library";

import { File, FileText, Folder, Image } from "lucide-react";

export function fileSize(size: number | null) {
  if (size === null) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} KiB`;
  return `${(size / 1024 / 1024).toFixed(1)} MiB`;
}
export function fileIcon(record: LibraryRecord) {
  if (record.entityType === "file_folder") return Folder;
  if (record.contentType?.startsWith("image/")) return Image;
  return record.contentType?.startsWith("text/") ? FileText : File;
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
} as const;
export function fileType(record: LibraryRecord) {
  if (record.entityType === "file_folder") return "Folder";
  const type = record.contentType ?? "";
  // SAFETY: the own-property check proves that type names one of the known media types.
  return Object.hasOwn(mediaLabels, type) ? mediaLabels[type as keyof typeof mediaLabels] : "File";
}
