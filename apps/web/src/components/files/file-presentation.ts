import {
  filePreviewKind,
  type LibraryRecord,
  type ListLibrary,
} from "@substrate/contracts/files/library";
import { imagePreviewType, videoContentType } from "@substrate/contracts/files/media";

import type { FilterField, FilterValue } from "@/components/filters";
import { filesLink, recordLink } from "@/lib/navigation/record-links";
import { File, Files, FileText, FileVideo, Folder, Image, UserRound, Users } from "lucide-react";

export const fileViews = [
  { key: "all", label: "All files", icon: Files, search: {} },
  { key: "mine", label: "My files", icon: UserRound, search: { view: "mine" } },
  { key: "shared", label: "Shared with me", icon: Users, search: { view: "shared" } },
] as const;

export type FileKind = NonNullable<ListLibrary["kind"]>;

export const fileFilterFields: FilterField<"type">[] = [
  {
    id: "type",
    label: "Type",
    icon: Files,
    kind: "option",
    options: [
      { value: "file", label: "Files" },
      { value: "folder", label: "Folders" },
    ],
  },
];

export const fileFilterValue = (kind?: FileKind): FilterValue<"type"> =>
  kind ? { type: { operator: "is", values: [kind] } } : {};

export function fileKindFromFilterValue(value: FilterValue<"type">): FileKind | undefined {
  const kind = value.type?.values[0];
  return kind === "file" || kind === "folder" ? kind : undefined;
}

export const fileLink = (organizationId: string, item: LibraryRecord) =>
  item.entityType === "file_folder"
    ? filesLink(organizationId, item.entityId)
    : recordLink(organizationId, item);

export function fileIcon(record: LibraryRecord) {
  if (record.entityType === "file_folder") return Folder;
  if (videoContentType(record.contentType, record.name)) return FileVideo;
  if (record.contentType?.startsWith("image/") || hasThumbnail(record)) return Image;
  return record.contentType?.startsWith("text/") ? FileText : File;
}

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
