import { View } from "react-native";

import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";

/** An unread or mention count. Matches the web `CountBadge`: one primary pill for every count. */
function CountBadge({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof View>, "children"> & { children: string }) {
  return (
    <View
      className={cn(
        "h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-primary px-1.5",
        className,
      )}
      {...props}
    >
      <Text className="text-xs font-semibold leading-none text-primary-foreground">{children}</Text>
    </View>
  );
}

export { CountBadge };
