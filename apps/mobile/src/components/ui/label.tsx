import { Platform } from "react-native";

import { cn } from "@/lib/utils";
import * as LabelPrimitive from "@rn-primitives/label";
import { cva, type VariantProps } from "class-variance-authority";

/** The web `labelVariants`: `default`, `caption`, and the 32dp pressable `row`. */
const labelVariants = cva("flex select-none flex-row items-center gap-2", {
  variants: {
    variant: {
      default: "",
      caption: "",
      row: "h-8 rounded-md px-2 active:bg-row-hover",
    },
  },
  defaultVariants: { variant: "default" },
});

// Web `leading-none`: the line is as tall as the text. Native needs it in dp, since a unitless 1
// would be a 1dp line.
const labelTextVariants = cva(
  cn("text-sm font-medium text-foreground", Platform.select({ web: "leading-none" })),
  {
    variants: {
      variant: {
        default: Platform.select({ native: "leading-[14px]" }),
        caption: cn(
          "text-xs font-normal text-muted-foreground",
          Platform.select({ native: "leading-3" }),
        ),
        row: cn("font-normal", Platform.select({ native: "leading-[14px]" })),
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Label({
  className,
  variant,
  onPress,
  onLongPress,
  onPressIn,
  onPressOut,
  disabled,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Text> & VariantProps<typeof labelVariants>) {
  return (
    <LabelPrimitive.Root
      className={cn(
        labelVariants({ variant }),
        Platform.select({
          web: "cursor-default peer-disabled:cursor-not-allowed peer-disabled:opacity-50 group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50",
        }),
        disabled && "opacity-50",
      )}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      disabled={disabled}
    >
      <LabelPrimitive.Text className={cn(labelTextVariants({ variant }), className)} {...props} />
    </LabelPrimitive.Root>
  );
}

export { Label };
