import { formatDuration } from "@/lib/agent-work/time";

export function CallDuration({
  startedAt,
  endedAt,
}: {
  startedAt: string;
  endedAt: string | null;
}) {
  if (!endedAt) return null;
  return (
    <span className="text-muted-foreground tabular-nums">
      · Lasted {formatDuration(Date.parse(endedAt) - Date.parse(startedAt))}
    </span>
  );
}
