import type { WorkspaceRoute } from "@/features/workspace/apps";
import {
  Activity,
  Bot,
  CalendarDays,
  Contact,
  Folder,
  Handshake,
  Inbox,
  LayoutDashboard,
  ListTodo,
  MessageSquare,
  Settings,
  Table2,
  type LucideIcon,
} from "lucide-react-native";

/** Each app's icon, as the web registry and DESIGN.md name them. */
export const appIcons: Record<WorkspaceRoute, LucideIcon> = {
  messages: MessageSquare,
  agents: Bot,
  tasks: ListTodo,
  tables: Table2,
  files: Folder,
  interfaces: LayoutDashboard,
  crm: Handshake,
  interactions: Activity,
  calendar: CalendarDays,
  contacts: Contact,
  inbox: Inbox,
  settings: Settings,
};
