import type { ComponentProps } from "react";

import { Slot } from "radix-ui";

const controlTargetClasses = {
  mobile:
    "[&_[data-slot=button]]:min-h-11 [&_[data-slot=input]]:min-h-11 sm:[&_[data-slot=button]]:min-h-0 sm:[&_[data-slot=input]]:min-h-0",
  auth: "[&_[data-slot=button][data-size=lg]]:min-h-11 sm:[&_[data-slot=button][data-size=lg]]:min-h-9 [&_[data-slot=input]]:h-11 sm:[&_[data-slot=input]]:h-8",
};

function ControlTarget({
  mode,
  ...props
}: Omit<ComponentProps<"div">, "className" | "style"> & {
  mode: keyof typeof controlTargetClasses;
}) {
  return <Slot.Root {...props} className={controlTargetClasses[mode]} style={undefined} />;
}

export { ControlTarget };
