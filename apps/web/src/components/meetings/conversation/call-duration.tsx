import { useNow } from "@/hooks/timing/use-now";
import { formatDuration } from "@/lib/agent-work/time";

export function CallDuration({
  startedAt,
  endedAt,
}: {
  startedAt: string;
  endedAt: string | null;
}) {
  const now = useNow(!endedAt);
  return (
    <span className="text-muted-foreground tabular-nums">
      · {endedAt ? "Lasted " : ""}
      {formatDuration((endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt))}
    </span>
  );
}
