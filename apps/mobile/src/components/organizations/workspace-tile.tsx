import { initials } from "@substrate/contracts/people/initials";

import { ActivityIndicator, View } from "react-native";

import { Image } from "@/components/ui/image";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useProfilePicture } from "@/features/messaging/queries/files/use-profile-picture";
import { cn } from "@/lib/utils";

/**
 * A workspace's logo, or its initials until a logo loads, as the web `WorkspaceTile`. `name`
 * undefined shows a loading tile; `opening` a spinner while the workspace opens.
 */
export function WorkspaceTile({
  name,
  logo,
  opening = false,
  size = "md",
}: {
  name?: string;
  logo?: string | null;
  opening?: boolean;
  /** `sm` is the switcher trigger's tile. */
  size?: "sm" | "md";
}) {
  const uri = useProfilePicture(logo);
  const box = size === "sm" ? "size-6 rounded-md" : "size-8 rounded-lg";
  if (name === undefined) return <Skeleton className={cn("shrink-0", box)} />;
  let content = <Text className="text-xs font-semibold text-foreground">{initials(name)}</Text>;
  if (opening) content = <ActivityIndicator size="small" />;
  else if (uri)
    content = (
      <Image source={{ uri }} contentFit="contain" className="size-full" accessible={false} />
    );
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      className={cn(
        "shrink-0 items-center justify-center overflow-hidden border border-border bg-surface shadow-sm",
        box,
      )}
    >
      {content}
    </View>
  );
}
