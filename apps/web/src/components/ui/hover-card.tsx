import * as React from "react";

import { cn } from "cn";
import { HoverCard as HoverCardPrimitive } from "radix-ui";

function HoverCard({ ...props }: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  return <HoverCardPrimitive.Root data-slot="hover-card" {...props} />;
}

function HoverCardTrigger(
  props: Omit<React.ComponentProps<typeof HoverCardPrimitive.Trigger>, "className" | "style">,
) {
  return (
    <HoverCardPrimitive.Trigger
      {...props}
      data-slot="hover-card-trigger"
      className={undefined}
      style={undefined}
    />
  );
}

function HoverCardContent({
  className,
  align = "center",
  sideOffset = 4,
  ...props
}: Omit<React.ComponentProps<typeof HoverCardPrimitive.Content>, "style">) {
  return (
    <HoverCardPrimitive.Portal data-slot="hover-card-portal">
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 w-64 origin-(--radix-hover-card-content-transform-origin) rounded-lg bg-popover p-2.5 text-sm text-popover-foreground shadow-floating ring-1 ring-foreground/10 outline-hidden duration-150 ease-out data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 data-closed:animate-out data-closed:duration-100 data-closed:fade-out-0 data-closed:zoom-out-97",
          className,
        )}
        {...props}
        style={undefined}
      />
    </HoverCardPrimitive.Portal>
  );
}

export { HoverCard, HoverCardTrigger, HoverCardContent };
