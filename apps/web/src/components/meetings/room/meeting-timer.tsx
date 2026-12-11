import { meetingExtraMinutes, type MeetingExtraMinutes } from "@substrate/contracts/meetings";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useNow } from "@/hooks/timing/use-now";
import { formatDuration } from "@/lib/agent-work/time";
import { cn } from "cn";
import { ChevronDown, Clock, Timer, TriangleAlert } from "lucide-react";

/** The countdown keeps the same space when its warning appears. */
export function MeetingTimer({
  startedAt,
  endsAt,
  onAddTime,
  pending = false,
}: {
  startedAt: string;
  endsAt?: string;
  onAddTime?: (minutes: MeetingExtraMinutes) => void;
  pending?: boolean;
}) {
  const now = useNow(true);
  const remaining = endsAt ? Math.max(0, Date.parse(endsAt) - now) : undefined;
  const warning = remaining !== undefined && remaining <= 60_000;
  const countdown = remaining !== undefined && (
    <span
      className={cn(
        "flex items-center gap-2 whitespace-nowrap",
        warning ? "text-warning-text" : "text-muted-foreground",
      )}
    >
      {warning ? <TriangleAlert aria-hidden="true" /> : <Timer aria-hidden="true" />}
      <span>
        {warning ? "Ends in " : ""}
        {formatDuration(remaining)}
        {warning ? "" : " left"}
      </span>
    </span>
  );
  return (
    <div
      aria-label="Meeting timer"
      className="mr-3 flex h-8 shrink-0 items-center border-r pr-4 text-xs tabular-nums"
    >
      {remaining === undefined && (
        <span className="flex w-28 items-center gap-2 whitespace-nowrap text-muted-foreground">
          <Clock aria-hidden="true" className="size-3.5" />
          {formatDuration(now - Date.parse(startedAt))} elapsed
        </span>
      )}
      {remaining !== undefined && onAddTime && (
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Add time"
                  title={`${formatDuration(now - Date.parse(startedAt))} elapsed. This call ends for everyone in ${formatDuration(remaining)}.`}
                  className="w-40 justify-between"
                  disabled={pending || remaining === 0}
                >
                  {countdown}
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Add time</TooltipContent>
          </Tooltip>
          {/* oxlint-disable shadcn/no-restyle -- Match this timer's menu to its trigger; all three fixed duration labels fit without wrapping. */}
          <DropdownMenuContent
            align="end"
            aria-label="Add time"
            className="w-(--radix-dropdown-menu-trigger-width) min-w-0"
          >
            <DropdownMenuLabel>Add time</DropdownMenuLabel>
            {meetingExtraMinutes.map((minutes) => (
              <DropdownMenuItem key={minutes} onSelect={() => onAddTime(minutes)}>
                {minutes} {minutes === 1 ? "minute" : "minutes"}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
          {/* oxlint-enable shadcn/no-restyle */}
        </DropdownMenu>
      )}
      {remaining !== undefined && !onAddTime && (
        <span
          className="flex h-7 w-36 items-center justify-center text-sm [&_svg]:size-3.5"
          title={`${formatDuration(now - Date.parse(startedAt))} elapsed. This call ends for everyone in ${formatDuration(remaining)}.`}
        >
          {countdown}
        </span>
      )}
      {/* Announce once at the threshold, not once per second. */}
      <span role="alert" className="sr-only">
        {warning ? "This call ends for everyone in less than one minute." : ""}
      </span>
    </div>
  );
}
