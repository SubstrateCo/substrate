import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Avatar as AvatarPrimitive } from "radix-ui";

const avatarVariants = cva(
  "group/avatar relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-6 data-[size=stage]:size-12 data-[size=xs]:size-5 data-[size=stage]:@3xs:size-16 data-[size=stage]:@xs:size-20 data-[size=stage]:@md:size-28 data-[size=stage]:@2xl:size-36 dark:after:mix-blend-lighten",
  {
    variants: {
      variant: {
        default: "",
        user: "*:data-[slot=avatar-fallback]:text-xs",
        agent: "rounded-md *:rounded-md after:rounded-md",
        picture: "overflow-hidden border border-border bg-muted after:hidden",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Avatar({
  className,
  size = "default",
  variant = "default",
  ...props
}: React.ComponentProps<typeof AvatarPrimitive.Root> & {
  /** `stage` grows with the nearest `@container`, for a video tile with no camera. */
  size?: "default" | "xs" | "sm" | "lg" | "stage";
} & VariantProps<typeof avatarVariants>) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      data-size={size}
      data-variant={variant}
      className={cn(avatarVariants({ variant, className }))}
      {...props}
    />
  );
}

function AvatarImage({ className, ...props }: React.ComponentProps<typeof AvatarPrimitive.Image>) {
  return (
    <AvatarPrimitive.Image
      data-slot="avatar-image"
      className={cn("aspect-square size-full rounded-full object-cover", className)}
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
      data-slot="avatar-fallback"
      className={cn(
        "flex size-full items-center justify-center rounded-full bg-muted text-sm font-medium text-muted-foreground group-data-[size=sm]/avatar:text-xs group-data-[size=stage]/avatar:text-base group-data-[size=xs]/avatar:text-xs group-data-[size=stage]/avatar:@3xs:text-xl group-data-[size=stage]/avatar:@xs:text-2xl group-data-[size=stage]/avatar:@md:text-3xl group-data-[size=stage]/avatar:@2xl:text-5xl",
        className,
      )}
      {...props}
    />
  );
}

function AvatarGroup({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="avatar-group"
      className={cn(
        "group/avatar-group flex items-center -space-x-1 *:rounded-full *:bg-rail *:ring-1 *:ring-rail",
        className,
      )}
      {...props}
    />
  );
}

function AvatarGroupCount({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="avatar-group-count"
      className={cn(
        "relative flex size-5 min-w-fit shrink-0 items-center justify-center px-1 text-xs font-medium text-muted-foreground tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

export { Avatar, AvatarImage, AvatarFallback, AvatarGroup, AvatarGroupCount };
