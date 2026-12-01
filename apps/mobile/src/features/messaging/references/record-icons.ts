import type { ContextEntityType } from "@substrate/contracts/context/input";

import {
  Building2,
  CalendarDays,
  CheckSquare,
  FolderKanban,
  Folder,
  File,
  Handshake,
  MessagesSquare,
  PanelsTopLeft,
  Table2,
  User,
  type LucideIcon,
} from "lucide-react-native";

/** The icon of each record type that messages link and mention. A new linkable type adds one. */
export const recordIcons = {
  task: CheckSquare,
  project: FolderKanban,
  contact: User,
  company: Building2,
  deal: Handshake,
  contact_interaction: MessagesSquare,
  table: Table2,
  table_row: Table2,
  calendar_event: CalendarDays,
  interface: PanelsTopLeft,
  file: File,
  file_folder: Folder,
} as const satisfies Record<ContextEntityType, LucideIcon>;
