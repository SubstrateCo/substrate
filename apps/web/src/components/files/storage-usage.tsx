import type { StorageUsage } from "@substrate/contracts/files/input";

import { storageAmount, storageMeter } from "./storage-level";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Progress } from "@/components/ui/progress";
import { cn } from "cn";
import { CircleAlert, TriangleAlert } from "lucide-react";

const frame = "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1";

/**
 * The workspace's pooled file storage: a small bar and its percent. The exact amounts are in the
 * tooltip and in the progress bar's value text; with `amounts` they are also shown, for touch
 * screens, which have no hover. `Progress` owns its colour, so a nearly full or full workspace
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
  if (!usage)
    return (
      <div aria-hidden="true" className={cn(frame, "invisible", className)}>
        <span className="w-16" />
        <span className="w-9 text-xs">0%</span>
      </div>
    );
  const { bar, percent, level } = storageMeter(usage);
  const used = `${storageAmount(usage.usedBytes)} of ${storageAmount(usage.quotaBytes)} used`;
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
        <Progress
          value={bar}
          aria-label="Workspace storage"
          getValueLabel={() => `${percent}%, ${label}`}
          className="w-16"
        />
        <span
          aria-hidden="true"
          className={cn(
            "text-xs font-medium whitespace-nowrap tabular-nums",
            !amounts && "w-9",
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
