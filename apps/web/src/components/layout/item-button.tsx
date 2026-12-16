import type { ComponentProps } from "react";

import { Item } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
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
      <Pressable
        type={type}
        className={cn(
          // oxlint-disable-next-line shadcn/no-restyle -- ItemButton owns row disabled/busy opacity; Pressable still owns the focus ring.
          "text-left hover:bg-row-hover disabled:pointer-events-none disabled:opacity-60 aria-busy:opacity-100 aria-pressed:bg-row-selected aria-pressed:text-row-selected-foreground",
          className,
        )}
        {...props}
      />
    </Item>
  );
}
