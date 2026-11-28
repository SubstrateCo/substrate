import type { WorkTone } from "@/lib/agent-work/status";
import { cn } from "cn";

const tones: Record<WorkTone, string> = {
  idle: "bg-muted-foreground",
  muted: "bg-muted-foreground",
  working: "bg-primary",
  attention: "bg-warning",
  done: "bg-success",
  failed: "bg-destructive",
};

const labels: Record<WorkTone, string> = {
  idle: "Agent is not working",
  muted: "Agent found nothing to report",
  working: "Agent is working",
  attention: "Agent needs you",
  done: "Agent finished",
  failed: "Agent work failed",
};

export function WorkIndicator({
  tone,
  label = labels[tone],
  compact = false,
}: {
  tone: WorkTone;
  label?: string;
  compact?: boolean;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "absolute rounded-full border",
        compact
          ? "-right-0.5 -bottom-0.5 size-2.5 border-sidebar"
          : "-right-1 -bottom-1 size-3 border-surface",
        tones[tone],
      )}
    />
  );
}
