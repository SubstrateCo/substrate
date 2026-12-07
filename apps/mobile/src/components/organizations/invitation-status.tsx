import { View } from "react-native";

import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { CircleCheck, CircleX, Clock, TimerOff, type LucideIcon } from "lucide-react-native";

const statuses = {
  pending: { label: "Pending", icon: Clock },
  expired: { label: "Expired", icon: TimerOff, className: "text-warning" },
  accepted: { label: "Accepted", icon: CircleCheck, className: "text-success" },
  rejected: { label: "Declined", icon: CircleX },
  canceled: { label: "Canceled", icon: CircleX },
} satisfies Record<string, { label: string; icon: LucideIcon; className?: string }>;

function invitationState(status: string, expired: boolean) {
  const key = status === "pending" && expired ? "expired" : status;
  const match = Object.entries(statuses).find(([name]) => name === key)?.[1];
  const state: { label: string; icon: LucideIcon; className?: string } = match ?? {
    label: "Unknown",
    icon: Clock,
  };
  return state;
}

/** One human state per invitation, as the web `InvitationStatus`. */
export function InvitationStatus({ status, expired }: { status: string; expired: boolean }) {
  const state = invitationState(status, expired);
  return (
    <View className="flex-row items-center gap-1.5">
      <Icon as={state.icon} className={cn("size-4 text-muted-foreground", state.className)} />
      <Text className="text-xs text-muted-foreground">{state.label}</Text>
    </View>
  );
}
