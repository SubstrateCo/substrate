import type { ContextEntityType } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";

import {
  Bot,
  Building2,
  CalendarDays,
  Contact,
  FolderKanban,
  Folder,
  File,
  Handshake,
  Hash,
  ListTodo,
  MessageSquare,
  MessageSquareText,
  MessagesSquare,
  PanelsTopLeft,
  UserRound,
  Table2,
  type LucideIcon,
} from "lucide-react";

const record = (type: ContextEntityType, icon: LucideIcon) => ({
  icon,
  label: recordTypes[type].label,
});

/** Every linkable record type and conversation kind. A new linkable type needs an icon here. */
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
  person: { icon: UserRound, label: "Person" },
  agent: { icon: Bot, label: "Agent" },
  channel: { icon: Hash, label: "Channel" },
  thread: { icon: MessagesSquare, label: "Thread" },
  message: { icon: MessageSquareText, label: "Message" },
} as const satisfies Record<
  ContextEntityType | "person" | "agent" | "channel" | "thread" | "message",
  { icon: LucideIcon; label: string }
>;
