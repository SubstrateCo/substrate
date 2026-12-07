import type { PresenceState } from "@substrate/contracts/presence";

import { View } from "react-native";

import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Circle, Moon } from "lucide-react-native";

const labels = {
  active: "Active",
  away: "Away",
  offline: "Offline",
  unknown: "Presence unavailable",
};

/**
 * A person's presence on the corner of their avatar: a filled dot when active, a moon when away,
 * a ring when offline. Place it inside a `relative` avatar container.
 */
export function PresenceDot({
  state,
  compact = false,
}: {
  state: PresenceState | "unknown";
  /** The smaller dot for dense rows and the sidebar. */
  compact?: boolean;
}) {
  const label = labels[state];
  if (state === "unknown") return <View accessible accessibilityLabel={label} />;
  return (
    <View
      accessible
      role="img"
      accessibilityLabel={label}
      className={cn(
        "absolute items-center justify-center rounded-full border",
        compact
          ? "-bottom-0.5 -right-0.5 size-2.5 border-sidebar"
          : "bottom-0 right-0 size-3 border-surface",
        state === "active" ? "bg-success" : "bg-surface",
      )}
    >
      {state === "away" ? (
        <Icon as={Moon} fill="currentColor" className="size-2 text-warning-text" />
      ) : null}
      {state === "offline" ? <Icon as={Circle} className="size-2 text-muted-foreground" /> : null}
    </View>
  );
}
