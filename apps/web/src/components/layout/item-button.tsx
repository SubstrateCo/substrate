import type { ComponentProps } from "react";

import { Item } from "@/components/ui/item";
import { cn } from "cn";

export function ItemButton({
  size,
  variant,
  type = "button",
  className,
  ...props
}: ComponentProps<"button"> & Pick<ComponentProps<typeof Item>, "size" | "variant">) {
  return (
    <Item asChild size={size} variant={variant}>
      <button
        type={type}
        className={cn(
          "text-left hover:bg-row-hover disabled:pointer-events-none disabled:opacity-60 aria-busy:opacity-100 aria-pressed:bg-row-selected aria-pressed:text-row-selected-foreground",
          className,
        )}
        {...props}
      />
    </Item>
  );
}
