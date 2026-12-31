import type { StorageUsage } from "@substrate/contracts/files/input";

import { storageMeter, storageTone } from "./storage-level";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Progress } from "@/components/ui/progress";
import { formatStorageAmount } from "@/lib/files/format-size";
import { cn } from "cn";
import { CircleAlert, Plus, TriangleAlert } from "lucide-react";

/** A plain line with exact amounts for touch screens. */
const line = "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1 text-xs";
/** Beside the header's `sm` buttons: their height, corners, border and text size. */
const chip =
  "flex h-7 shrink-0 items-center gap-2 rounded-md border border-control-border bg-card px-2.5 text-sm";

function storageAlert(tone: ReturnType<typeof storageTone>) {
  if (tone === "warning")
    return <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning-text" />;
  if (tone === "destructive")
    return <CircleAlert aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />;
  return null;
}

/**
 * The workspace's pooled file storage: a small bar and its percent. The exact amounts are in the
 * tooltip and in the progress bar's value text. By default it is a chip the size of the header's
 * buttons; with `amounts` it is a plain line that also shows the amounts, for touch screens, which
 * have no hover. The bar, percent and status icon share the storage warning level.
 * While the usage loads (`usage` undefined)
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
  const barWidth = amounts ? "w-16" : "w-20";
  if (!usage)
    return (
      <div aria-hidden="true" className={cn(frame, "invisible", className)}>
        <span className={barWidth} />
        <span className={amounts ? "w-9" : "w-10"}>0%</span>
      </div>
    );
  const { bar, percent, level } = storageMeter(usage);
  const tone = storageTone(level);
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
        {storageAlert(tone)}
        <div className={cn(barWidth, !amounts && "grow")}>
          <Progress
            value={bar}
            tone={tone}
            aria-label="Workspace storage"
            getValueLabel={() => `${percent}%, ${label}`}
          />
        </div>
        <span
          aria-hidden="true"
          className={cn(
            "font-medium whitespace-nowrap tabular-nums",
            !amounts && "w-10 text-right",
            tone === "primary" && "text-muted-foreground",
            tone === "warning" && "text-warning-text",
            tone === "destructive" && "text-destructive",
          )}
        >
          {percent}%{amounts && ` · ${used}`}
        </span>
      </div>
    </ActionTooltip>
  );
}

export function StorageAddIcon({ usage }: { usage?: StorageUsage }) {
  const meter = usage ? storageMeter(usage) : undefined;
  const tone = meter ? storageTone(meter.level) : "primary";
  return (
    <span aria-hidden="true" className="relative flex size-8 items-center justify-center">
      {meter && (
        <svg viewBox="0 0 32 32" fill="none" className="absolute inset-0 size-8">
          <circle cx="16" cy="16" r="13" strokeWidth="2" className="stroke-border" />
          {meter.bar > 0 && (
            <circle
              cx="16"
              cy="16"
              r="13"
              pathLength="100"
              strokeWidth="2"
              stroke="currentColor"
              strokeLinecap="round"
              strokeDasharray={`${meter.bar} 100`}
              transform="rotate(-90 16 16)"
              className={cn(
                tone === "primary" && "text-primary",
                tone === "warning" && "text-warning",
                tone === "destructive" && "text-destructive",
              )}
            />
          )}
        </svg>
      )}
      <Plus aria-hidden="true" className="size-4" />
    </span>
  );
}
