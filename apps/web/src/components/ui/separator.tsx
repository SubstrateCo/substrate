import * as React from "react";

import { Separator as SeparatorPrimitive } from "radix-ui";

function Separator({
  orientation = "horizontal",
  decorative = true,
  ...props
}: Omit<React.ComponentProps<typeof SeparatorPrimitive.Root>, "className" | "style">) {
  return (
    <SeparatorPrimitive.Root
      {...props}
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className="shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch"
      style={undefined}
    />
  );
}

export { Separator };
