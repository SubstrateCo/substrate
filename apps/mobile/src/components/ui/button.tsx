import { createContext, useContext } from "react";
import { Platform } from "react-native";

import {
  buttonTextVariants,
  buttonVariants,
  expandedVariants,
  iconSizes,
  selectedTextVariants,
  selectedVariants,
  stillVariants,
  touchSlop,
} from "@/components/ui/button-variants";
import { IconClassContext } from "@/components/ui/icon";
import { Pressable, type PressableProps } from "@/components/ui/pressable";
import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { VariantProps } from "class-variance-authority";

/**
 * Classes a container gives every button inside it, like a web `[&_button]:` rule: the phone
 * dialog footer makes its actions at least 44dp high.
 */
const ButtonFrameContext = createContext<string | undefined>(undefined);

/** Focus and pointer classes for the Expo web preview only. */
const webFrame = Platform.select({
  web: "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 whitespace-nowrap outline-none disabled:pointer-events-none",
});
const webText = Platform.select({ web: "pointer-events-none" });

type ButtonProps = PressableProps & VariantProps<typeof buttonVariants>;

/**
 * The web `Button`: the same variants and sizes (see `button-variants.ts`). A control under 44dp
 * keeps its web size and gets a larger touch area through `hitSlop`.
 */
function Button({
  className,
  variant,
  size,
  hitSlop,
  pressScale,
  accessibilityState,
  ...props
}: ButtonProps) {
  const resolvedVariant = variant ?? "default";
  const resolvedSize = size ?? "default";
  const selected = Boolean(accessibilityState?.selected ?? props["aria-selected"]);
  const expanded = Boolean(accessibilityState?.expanded ?? props["aria-expanded"]);
  const iconOnly = resolvedSize.startsWith("icon");
  const frame = useContext(ButtonFrameContext);
  // A minimum height from the caller or a container means "at least": the size's fixed height
  // would otherwise win on Android and clip the content.
  const grows = /(^|\s)min-h-/.test(`${frame ?? ""} ${className ?? ""}`);
  return (
    <TextClassContext.Provider
      value={cn(
        buttonTextVariants({ variant, size }),
        webText,
        selected && selectedTextVariants[resolvedVariant],
        // Web `destructive-ghost` icon buttons rest muted.
        resolvedVariant === "destructive-ghost" && iconOnly && "text-muted-foreground",
      )}
    >
      <IconClassContext.Provider value={iconSizes[resolvedSize]}>
        <Pressable
          className={cn(
            props.disabled && "opacity-50",
            buttonVariants({ variant, size }),
            webFrame,
            selected && selectedVariants[resolvedVariant],
            expanded && expandedVariants[resolvedVariant],
            frame,
            className,
            grows && "h-auto",
          )}
          role="button"
          hitSlop={hitSlop ?? touchSlop(resolvedSize)}
          pressScale={pressScale ?? !stillVariants.has(resolvedVariant)}
          accessibilityState={accessibilityState}
          {...props}
        />
      </IconClassContext.Provider>
    </TextClassContext.Provider>
  );
}

export { Button, ButtonFrameContext };
export type { ButtonProps };
