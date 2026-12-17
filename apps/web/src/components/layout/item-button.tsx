import type { ComponentProps } from "react";

import { Item } from "@/components/ui/item";

export function ItemButton({
  size,
  variant,
  type = "button",
  ...props
}: Omit<ComponentProps<"button">, "className" | "style"> &
  Pick<ComponentProps<typeof Item>, "size" | "variant">) {
  return (
    <Item asChild size={size} variant={variant}>
      {/* oxlint-disable-next-line design/no-native-element -- The existing Item asChild owns this row's layout, focus ring, and border; its native child owns the button interaction state. */}
      <button
        type={type}
        {...props}
        className="text-left hover:bg-row-hover disabled:pointer-events-none disabled:opacity-60 aria-busy:opacity-100 aria-pressed:bg-row-selected aria-pressed:text-row-selected-foreground"
        style={undefined}
      />
    </Item>
  );
}
