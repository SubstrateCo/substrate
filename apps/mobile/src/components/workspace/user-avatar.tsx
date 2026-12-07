import { initials } from "@substrate/contracts/people/initials";
import type { PresenceState } from "@substrate/contracts/presence";

import { View } from "react-native";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PresenceDot } from "@/components/ui/presence-dot";
import { Text } from "@/components/ui/text";
import { useProfilePicture } from "@/features/messaging/queries/files/use-profile-picture";
import { cn } from "@/lib/utils";

/** The signed-in person's picture or initials, as the web user menu's `Avatar variant="user"`. */
export function UserAvatar({
  name,
  image,
  presence,
  className = "size-9",
  compact = false,
}: {
  name: string;
  image?: string | null;
  presence?: PresenceState | "unknown";
  className?: string;
  compact?: boolean;
}) {
  const uri = useProfilePicture(image);
  return (
    <View className={cn("relative", className)}>
      <Avatar alt="" className="size-full">
        {uri ? <AvatarImage source={{ uri }} /> : null}
        <AvatarFallback className="bg-accent">
          <Text className="text-xs font-semibold text-accent-foreground">{initials(name)}</Text>
        </AvatarFallback>
      </Avatar>
      {presence ? <PresenceDot state={presence} compact={compact} /> : null}
    </View>
  );
}
