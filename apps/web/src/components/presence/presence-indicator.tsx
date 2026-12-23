import type { PresenceState } from "@substrate/contracts/presence";

import { cn } from "cn";
import { Circle, Moon } from "lucide-react";

const labels = {
  active: "Active",
  away: "Away",
  offline: "Offline",
  unknown: "Presence unavailable",
};

export function PresenceIndicator({ state }: { state: PresenceState | "unknown" }) {
  const text = labels[state];
  if (state === "unknown") return <span role="img" aria-label={text} className="sr-only" />;
  return (
    <span
      data-slot="presence"
      role="img"
      aria-label={text}
      title={text}
      className={cn(
        "absolute grid place-items-center rounded-full",
        state === "active" && "border border-transparent bg-success bg-clip-padding",
      )}
    >
      {state === "away" && (
        <Moon aria-hidden="true" className="size-2 fill-current text-warning-text" />
      )}
      {state === "offline" && (
        <Circle aria-hidden="true" className="size-2 text-muted-foreground" />
      )}
    </span>
  );
}
