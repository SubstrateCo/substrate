import type { ListLibrary } from "@substrate/contracts/files/library";

import type { FilterField, FilterValue } from "@/components/filters";
import { Files } from "lucide-react";

export type FileKind = NonNullable<ListLibrary["kind"]>;
export type FileFilterFieldId = "type";

export const fileFilterFields: FilterField<FileFilterFieldId>[] = [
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

export function fileFilterValue(kind?: FileKind): FilterValue<FileFilterFieldId> {
  return kind ? { type: { operator: "is", values: [kind] } } : {};
}

export function fileKindFromFilterValue(
  value: FilterValue<FileFilterFieldId>,
): FileKind | undefined {
  const kind = value.type?.values[0];
  return kind === "file" || kind === "folder" ? kind : undefined;
}
