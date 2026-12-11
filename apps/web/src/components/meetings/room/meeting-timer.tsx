import { Tag } from "@/components/feedback/badges/tag";
import { useNow } from "@/hooks/timing/use-now";
import { formatDuration } from "@/lib/agent-work/time";
import { Clock, Timer, TriangleAlert } from "lucide-react";

/** The countdown keeps the same space when its warning appears. */
export function MeetingTimer({ startedAt, endsAt }: { startedAt: string; endsAt?: string }) {
  const now = useNow(true);
  const remaining = endsAt ? Math.max(0, Date.parse(endsAt) - now) : undefined;
  const warning = remaining !== undefined && remaining <= 60_000;
  return (
    <div
      aria-label="Meeting timer"
      className="mr-3 flex h-8 shrink-0 items-center gap-4 border-r pr-4 text-xs tabular-nums"
    >
      {remaining === undefined ? (
        <span className="flex w-28 items-center gap-2 whitespace-nowrap text-muted-foreground">
          <Clock aria-hidden="true" className="size-3.5" />
          {formatDuration(now - Date.parse(startedAt))} elapsed
        </span>
      ) : (
        <span
          className="w-36"
          title={`${formatDuration(now - Date.parse(startedAt))} elapsed. This call ends for everyone in ${formatDuration(remaining)}.`}
        >
          <Tag
            tone={warning ? "warning" : "default"}
            icon={
              warning ? (
                <TriangleAlert aria-hidden="true" className="size-3.5" />
              ) : (
                <Timer aria-hidden="true" className="size-3.5" />
              )
            }
            className="w-full justify-center whitespace-nowrap"
          >
            {warning ? "Ends in " : ""}
            {formatDuration(remaining)}
            {warning ? "" : " left"}
          </Tag>
        </span>
      )}
      {/* Announce once at the threshold, not once per second. */}
      <span role="alert" className="sr-only">
        {warning ? "This call ends for everyone in less than one minute." : ""}
      </span>
    </div>
  );
}
