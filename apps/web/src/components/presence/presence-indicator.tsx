import type { PresenceState } from "@substrate/contracts/presence";

import { cn } from "cn";
import { Circle, Moon } from "lucide-react";

const labels = {
  active: "Active",
  away: "Away",
  offline: "Offline",
  unknown: "Presence unavailable",
};

export function PresenceIndicator({
  state,
  compact = false,
}: {
  state: PresenceState | "unknown";
  compact?: boolean;
}) {
  const text = labels[state];
  if (state === "unknown") return <span role="img" aria-label={text} className="sr-only" />;
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cn(
        "absolute grid place-items-center rounded-full border",
        compact
          ? "-right-0.5 -bottom-0.5 size-2.5 border-sidebar max-md:size-2"
          : "right-0 bottom-0 size-3 border-surface max-md:size-2.5",
        state === "active" ? "bg-success" : "bg-surface",
      )}
    >
      {state === "away" && (
        <Moon
          aria-hidden="true"
          className="size-2 fill-current text-warning-text max-md:size-1.5"
        />
      )}
      {state === "offline" && (
        <Circle aria-hidden="true" className="size-2 text-muted-foreground max-md:size-1.5" />
      )}
    </span>
  );
}
