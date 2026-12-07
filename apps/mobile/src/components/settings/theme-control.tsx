import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { setThemePreference, useThemePreference, type ThemePreference } from "@/theme";
import { Monitor, Moon, Sun } from "lucide-react-native";

const options = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const satisfies readonly { value: ThemePreference; label: string; icon: typeof Sun }[];

/** Light, dark, or the system's theme, as the web `ThemeControl`. `iconOnly` hides the labels. */
export function ThemeControl({
  iconOnly = false,
  className,
}: {
  iconOnly?: boolean;
  className?: string;
}) {
  const theme = useThemePreference();
  return (
    <View
      role="radiogroup"
      accessibilityLabel="Theme"
      className={cn("flex-row gap-0.5 rounded-lg bg-muted p-0.5", className)}
    >
      {options.map((option) => {
        const selected = theme === option.value;
        return (
          <Button
            key={option.value}
            variant="ghost"
            size="sm"
            role="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: selected }}
            pressScale={false}
            onPress={() => {
              if (selected) return;
              haptic("selection");
              setThemePreference(option.value);
            }}
            className={cn(
              "min-w-7",
              !iconOnly && "flex-1",
              selected &&
                "bg-background shadow-sm active:bg-background dark:bg-foreground/[0.12] dark:active:bg-foreground/[0.12]",
            )}
          >
            <Icon
              as={option.icon}
              className={selected ? "text-foreground" : "text-muted-foreground"}
            />
            {iconOnly ? null : (
              <Text
                className={cn("text-xs", selected ? "text-foreground" : "text-muted-foreground")}
              >
                {option.label}
              </Text>
            )}
          </Button>
        );
      })}
    </View>
  );
}
