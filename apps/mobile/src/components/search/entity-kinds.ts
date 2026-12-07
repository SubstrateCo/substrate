import type { ContextEntityType } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";

import {
  Building2,
  CalendarDays,
  Contact,
  File,
  Folder,
  FolderKanban,
  Handshake,
  ListTodo,
  MessageSquare,
  MessageSquareText,
  PanelsTopLeft,
  Table2,
  type LucideIcon,
} from "lucide-react-native";

const record = (type: ContextEntityType, icon: LucideIcon) => ({
  icon,
  label: recordTypes[type].label,
});

/** Each record kind's icon and label, as the web `entityKinds` and DESIGN.md name them. */
export const entityKinds = {
  task: record("task", ListTodo),
  table: record("table", Table2),
  table_row: record("table_row", Table2),
  project: record("project", FolderKanban),
  contact: record("contact", Contact),
  company: record("company", Building2),
  deal: record("deal", Handshake),
  contact_interaction: record("contact_interaction", MessageSquare),
  calendar_event: record("calendar_event", CalendarDays),
  interface: record("interface", PanelsTopLeft),
  file: record("file", File),
  file_folder: record("file_folder", Folder),
  message: { icon: MessageSquareText, label: "Message" },
} as const satisfies Record<ContextEntityType | "message", { icon: LucideIcon; label: string }>;
