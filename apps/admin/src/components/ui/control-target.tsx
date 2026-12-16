import type { ComponentProps } from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

const controlTargetVariants = cva("", {
  variants: {
    mode: {
      mobile:
        "[&_[data-slot=button]]:min-h-11 [&_[data-slot=input]]:min-h-11 sm:[&_[data-slot=button]]:min-h-0 sm:[&_[data-slot=input]]:min-h-0",
      auth: "[&_[data-slot=button][data-size=lg]]:min-h-11 sm:[&_[data-slot=button][data-size=lg]]:min-h-9 [&_[data-slot=input]]:h-11 sm:[&_[data-slot=input]]:h-8",
    },
  },
});

function ControlTarget({
  asChild = false,
  mode,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof controlTargetVariants> & {
    asChild?: boolean;
    mode: NonNullable<VariantProps<typeof controlTargetVariants>["mode"]>;
  }) {
  const Comp = asChild ? Slot.Root : "div";
  return <Comp {...props} className={cn(controlTargetVariants({ mode }))} style={undefined} />;
}

export { ControlTarget };
