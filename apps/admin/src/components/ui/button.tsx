import * as React from "react";

import { buttonVariants } from "./button-variants";
import type { VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

function Button({
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: Omit<React.ComponentProps<"button">, "className" | "style"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      {...props}
      className={cn(buttonVariants({ variant, size }))}
      style={undefined}
    />
  );
}

export { Button };
