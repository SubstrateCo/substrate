import { interfaceIconNames, type InterfaceNode } from "@substrate/contracts/interfaces";

import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  Calendar,
  Check,
  CircleCheck,
  CircleHelp,
  Clock,
  Contact,
  DollarSign,
  File,
  Flag,
  Folder,
  Heart,
  House,
  Info,
  List,
  Mail,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Star,
  Table2,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  User,
  Users,
  Utensils,
  X,
  type LucideIcon,
} from "lucide-react";
import { z } from "zod";

type InterfaceIconName = (typeof interfaceIconNames)[number];
type PropValue = InterfaceNode["props"][string] | undefined;

const iconNameSchema = z.enum(interfaceIconNames);

export const INTERFACE_ICONS: Record<InterfaceIconName, LucideIcon> = {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  Calendar,
  Check,
  CircleCheck,
  CircleHelp,
  Clock,
  Contact,
  DollarSign,
  File,
  Flag,
  Folder,
  Heart,
  House,
  Info,
  List,
  Mail,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  Star,
  Table2,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  User,
  Users,
  Utensils,
  X,
};

export function resolveInterfaceIcon(name: PropValue): LucideIcon | null {
  const parsed = iconNameSchema.safeParse(name);
  return parsed.success ? INTERFACE_ICONS[parsed.data] : null;
}
