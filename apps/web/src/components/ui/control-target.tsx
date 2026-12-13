import type { ComponentProps } from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

const controlTargetVariants = cva("", {
  variants: {
    mode: {
      coarse: "pointer-coarse:[&_button]:min-h-11",
      "coarse-square": "pointer-coarse:[&_button]:min-h-11 pointer-coarse:[&_button]:min-w-11",
      phone:
        "max-md:pointer-coarse:[&_[data-size^=icon]]:min-w-11 max-md:pointer-coarse:[&_[data-slot=button]]:min-h-11 max-md:pointer-coarse:[&_[data-slot=select-trigger]]:min-h-11",
      "phone-icons": "max-md:pointer-coarse:[&_button[data-size^=icon]]:size-11",
      "small-icons": "max-sm:[&_button]:size-11",
      auth: "[&_[data-slot=button][data-size=lg]]:min-h-11 sm:[&_[data-slot=button][data-size=lg]]:min-h-9 [&_[data-slot=input]]:h-11 sm:[&_[data-slot=input]]:h-8",
    },
    compactGroups: {
      true: "max-md:pointer-coarse:[&_[data-slot=button-group]_button[data-size^=icon]]:size-8",
    },
  },
});

function ControlTarget({
  asChild = false,
  mode,
  compactGroups,
  className,
  ...props
}: ComponentProps<"div"> &
  VariantProps<typeof controlTargetVariants> & {
    asChild?: boolean;
    mode: NonNullable<VariantProps<typeof controlTargetVariants>["mode"]>;
  }) {
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp className={cn(controlTargetVariants({ mode, compactGroups }), className)} {...props} />
  );
}

export { ControlTarget };
