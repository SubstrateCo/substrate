import type { ReactNode } from "react";
import { ActivityIndicator } from "react-native";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme";

/**
 * The full-width action of an auth page, as the web `PendingButton size="lg"`. While pending it
 * keeps its label beside a spinner and ignores presses.
 */
export function SubmitButton({
  pending = false,
  disabled,
  variant = "default",
  label,
  icon,
  onPress,
  accessibilityLabel,
}: {
  pending?: boolean;
  disabled?: boolean;
  variant?: "default" | "outline" | "destructive";
  label: string;
  icon?: ReactNode;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const { colors } = useTheme();
  return (
    <Button
      variant={variant}
      disabled={pending || disabled}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ busy: pending, disabled: pending || disabled }}
      className={cn("min-h-11 w-full", pending && "opacity-100")}
    >
      {pending ? (
        <ActivityIndicator
          size="small"
          color={variant === "default" ? colors["primary-foreground"] : colors.foreground}
        />
      ) : (
        icon
      )}
      <Text>{label}</Text>
    </Button>
  );
}
