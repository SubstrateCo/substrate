import type { CalendarSyncStatus } from "@substrate/contracts/calendar";

import { Tag } from "@/components/feedback/badges/tag";
import { syncingLabel, syncStatusLabels, type StatusTone } from "@/lib/calendar/labels";
import {
  Check,
  CircleAlert,
  Clock,
  Pause,
  TriangleAlert,
  Unlink,
  type LucideIcon,
} from "lucide-react";

const toneIcons: Partial<Record<StatusTone, LucideIcon>> = {
  success: Check,
  warning: TriangleAlert,
  destructive: CircleAlert,
};

/** Neutral statuses share a tone, so each names itself with its own icon. */
const neutralIcons: Partial<Record<CalendarSyncStatus, LucideIcon>> = {
  pending: Clock,
  paused: Pause,
  disconnected: Unlink,
};

export function CalendarStatusTag({
  status,
  syncing = false,
}: {
  status: CalendarSyncStatus;
  syncing?: boolean;
}) {
  const { label, tone } = syncing ? syncingLabel : syncStatusLabels[status];
  const Icon =
    syncing || tone === "working" ? undefined : (toneIcons[tone] ?? neutralIcons[status]);
  return (
    <Tag
      tone={tone === "neutral" ? "default" : tone}
      icon={Icon && <Icon aria-hidden="true" className="size-3 shrink-0" />}
      className="shrink-0"
    >
      {label}
    </Tag>
  );
}
