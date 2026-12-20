import type { RecordTypes } from "../records/registry.ts";

const common = {
  apps: [],
  sharing: "grants",
  parent: "file_folder",
  context: true,
  search: true,
  managed: false,
  interfaceLink: true,
  archive: false,
  discuss: false,
  attach: false,
  share: true,
  delete: true,
} as const;

export const fileRecordTypes = {
  file: { ...common, extensions: true, label: "File", plural: "Files" },
  file_folder: { ...common, label: "Folder", plural: "Folders" },
} as const satisfies RecordTypes<"file" | "file_folder">;
