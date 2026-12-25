import type { ComponentProps } from "react";

import { Slot } from "radix-ui";

const controlTargetClasses = {
  mobile:
    "[&_[data-slot=button]]:min-h-11 [&_[data-slot=input]]:min-h-11 sm:[&_[data-slot=button]]:min-h-0 sm:[&_[data-slot=input]]:min-h-0",
  auth: "[&_[data-slot=button][data-size=lg]]:min-h-11 sm:[&_[data-slot=button][data-size=lg]]:min-h-9 [&_[data-slot=input]]:h-11 sm:[&_[data-slot=input]]:h-8",
};

function ControlTarget({
  asChild = false,
  mode,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style"> & {
  asChild?: boolean;
  mode: keyof typeof controlTargetClasses;
}) {
  const Comp = asChild ? Slot.Root : "div";
  return <Comp {...props} className={controlTargetClasses[mode]} style={undefined} />;
}

export { ControlTarget };
