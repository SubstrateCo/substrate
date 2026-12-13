import type { ComponentProps } from "react";

import { ActionTooltip } from "./action-tooltip";
import { Button } from "@/components/ui/button";

export function IconAction({
  label,
  variant = "ghost",
  size = "icon-sm",
  ...button
}: {
  label: string;
  variant?: "ghost" | "outline" | "accent" | "destructive-ghost";
  size?: "icon" | "icon-xs" | "icon-sm" | "icon-touch" | "xs" | "sm" | "selection";
} & Omit<ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <ActionTooltip label={label}>
      <Button variant={variant} size={size} aria-label={label} {...button} />
    </ActionTooltip>
  );
}
