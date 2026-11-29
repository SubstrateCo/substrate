import type { WorkTone } from "@/lib/agent-work/status";
import { cn } from "cn";

const tones = {
  working: "bg-primary",
  attention: "bg-warning",
};

const labels = {
  working: "Agent is working",
  attention: "Agent needs you",
};

export function WorkIndicator({
  tone,
  label,
  compact = false,
}: {
  tone: WorkTone;
  label?: string;
  compact?: boolean;
}) {
  if (tone !== "working" && tone !== "attention") return null;
  const text = label ?? labels[tone];
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cn(
        "absolute rounded-full border",
        compact
          ? "-right-0.5 -bottom-0.5 size-2.5 border-sidebar"
          : "right-0 bottom-0 size-3 border-surface",
        tones[tone],
      )}
    />
  );
}
