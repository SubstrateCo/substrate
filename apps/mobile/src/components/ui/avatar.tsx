import { View } from "react-native";

import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import * as AvatarPrimitive from "@rn-primitives/avatar";

type AvatarSize = "default" | "xs" | "sm" | "lg";

/** The web `Avatar` sizes: 32dp, `xs` 20dp, `sm` 24dp, `lg` 40dp. */
const avatarSizes: Record<AvatarSize, string> = {
  default: "size-8",
  xs: "size-5",
  sm: "size-6",
  lg: "size-10",
};

/** The web `AvatarFallback` initials: `text-sm`, and `text-xs` at `xs` and `sm`. */
const fallbackText: Record<AvatarSize, string> = {
  default: "text-sm font-medium text-muted-foreground",
  xs: "text-xs font-medium text-muted-foreground",
  sm: "text-xs font-medium text-muted-foreground",
  lg: "text-sm font-medium text-muted-foreground",
};

function Avatar({
  className,
  size = "default",
  children,
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Root> & { size?: AvatarSize }) {
  return (
    <TextClassContext.Provider value={fallbackText[size]}>
      <AvatarPrimitive.Root
        className={cn(
          "relative flex shrink-0 overflow-hidden rounded-full",
          avatarSizes[size],
          className,
        )}
        {...props}
      >
        {children}
        {/* The web draws a hairline ring over the picture (`after:border-border`). */}
        <View pointerEvents="none" className="absolute inset-0 rounded-full border border-border" />
      </AvatarPrimitive.Root>
    </TextClassContext.Provider>
  );
}

function AvatarImage({ className, ...props }: React.ComponentProps<typeof AvatarPrimitive.Image>) {
  return (
    <AvatarPrimitive.Image
      className={cn("aspect-square size-full rounded-full", className)}
      {...props}
    />
  );
}

function AvatarFallback({
  className,
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Fallback>) {
  return (
    <AvatarPrimitive.Fallback
      className={cn(
        "flex size-full flex-row items-center justify-center rounded-full bg-muted",
        className,
      )}
      {...props}
    />
  );
}

export { Avatar, AvatarFallback, AvatarImage };
export type { AvatarSize };
