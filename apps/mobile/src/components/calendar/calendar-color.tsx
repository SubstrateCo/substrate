import { View } from "react-native";

import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/provider";

/** A calendar's color, or the primary color when the provider gives none. */
export function useCalendarColor(color: string | null) {
  const { colors } = useTheme();
  return color ?? colors.primary;
}

/** The color with an opacity, for the tinted event blocks. Provider colors are `#rrggbb`. */
export function tint(color: string, opacity: number) {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  return `${color}${Math.round(opacity * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

export function CalendarColorDot({
  color,
  className,
}: {
  color: string | null;
  className?: string;
}) {
  const value = useCalendarColor(color);
  return (
    <View
      accessible={false}
      className={cn("size-2.5 rounded-full", className)}
      style={{ backgroundColor: value }}
    />
  );
}
