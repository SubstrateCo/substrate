import type { LibraryRecord } from "./library.ts";

type LibraryEntry = Pick<LibraryRecord, "entityType" | "contentType" | "name">;

/** Folders first, then by name, as every library view lists them. */
export function libraryOrder<T extends LibraryEntry>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      Number(b.entityType === "file_folder") - Number(a.entityType === "file_folder") ||
      a.name.localeCompare(b.name),
  );
}

export function fileSize(size: number | null) {
  if (size === null) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} KiB`;
  return `${(size / 1024 / 1024).toFixed(1)} MiB`;
}

/** The icon family of a library entry; each app maps it to its own icon set. */
export function fileIconKind(record: LibraryEntry): "folder" | "image" | "text" | "file" {
  if (record.entityType === "file_folder") return "folder";
  if (record.contentType?.startsWith("image/")) return "image";
  return record.contentType?.startsWith("text/") ? "text" : "file";
}

/** The image types the server can render as a preview. */
const thumbnailTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export function hasThumbnail(record: LibraryEntry) {
  return record.entityType === "file" && thumbnailTypes.has(record.contentType ?? "");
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
export function fileType(record: LibraryEntry) {
  if (record.entityType === "file_folder") return "Folder";
  const type = record.contentType ?? "";
  // SAFETY: the own-property check proves that type names one of the known media types.
  return Object.hasOwn(mediaLabels, type) ? mediaLabels[type as keyof typeof mediaLabels] : "File";
}
