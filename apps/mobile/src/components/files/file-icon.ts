import type { LibraryRecord } from "@substrate/contracts/files/library";
import { fileIconKind } from "@substrate/contracts/files/presentation";

import { File, FileText, Folder, Image } from "lucide-react-native";

const icons = { folder: Folder, image: Image, text: FileText, file: File } as const;

export function fileIcon(record: Pick<LibraryRecord, "entityType" | "contentType" | "name">) {
  return icons[fileIconKind(record)];
}
