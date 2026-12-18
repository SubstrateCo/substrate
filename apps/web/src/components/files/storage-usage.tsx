import type { StorageUsage } from "@substrate/contracts/files/input";

import { storageMeter } from "./storage-level";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Progress } from "@/components/ui/progress";
import { formatStorageAmount } from "@/lib/files/format-size";
import { cn } from "cn";
import { CircleAlert, TriangleAlert } from "lucide-react";

/** The line under the header on phones: no box, with the amounts as text. */
const line = "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1 text-xs";
/** Beside the header's `sm` buttons: their height, corners, border and text size. */
const chip =
  "flex h-7 shrink-0 items-center gap-2 rounded-md border border-control-border bg-card px-2.5 text-sm";

/**
 * The workspace's pooled file storage: a small bar and its percent. The exact amounts are in the
 * tooltip and in the progress bar's value text. By default it is a chip the size of the header's
 * buttons; with `amounts` it is a plain line that also shows the amounts, for touch screens, which
 * have no hover. `Progress` owns its colour, so a nearly full or full workspace
 * shows in the percent and its warning or error icon. While the usage loads (`usage` undefined)
 * the indicator keeps its space empty, so the header does not move when it arrives.
 */
export function StorageUsageIndicator({
  usage,
  amounts = false,
  className,
}: {
  usage: StorageUsage | undefined;
  amounts?: boolean;
  className?: string;
}) {
  const frame = amounts ? line : chip;
  if (!usage)
    return (
      <div aria-hidden="true" className={cn(frame, "invisible", className)}>
        <span className={amounts ? "w-16" : "w-20"} />
        <span className={amounts ? "w-9" : "w-10"}>0%</span>
      </div>
    );
  const { bar, percent, level } = storageMeter(usage);
  const used = `${formatStorageAmount(usage.usedBytes)} of ${formatStorageAmount(usage.quotaBytes)} used`;
  const label = level === "full" ? `${used}. Storage is full: delete files to upload more.` : used;
  return (
    <ActionTooltip label={label}>
      <div
        // Focus opens the tooltip with the exact amounts, as hover does.
        tabIndex={0}
        className={cn(
          frame,
          "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
          className,
        )}
      >
        {level === "warning" && (
          <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning-text" />
        )}
        {level === "full" && (
          <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
        )}
        <div className={amounts ? "w-16" : "w-20"}>
          <Progress
            value={bar}
            aria-label="Workspace storage"
            getValueLabel={() => `${percent}%, ${label}`}
          />
        </div>
        <span
          aria-hidden="true"
          className={cn(
            "font-medium whitespace-nowrap tabular-nums",
            !amounts && "w-10 text-right",
            level === "normal" && "text-muted-foreground",
            level === "warning" && "text-warning-text",
            level === "full" && "text-destructive",
          )}
        >
          {percent}%{amounts && ` · ${used}`}
        </span>
      </div>
    </ActionTooltip>
  );
}
