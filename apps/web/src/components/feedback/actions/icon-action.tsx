import type { ComponentProps } from "react";

import { ActionTooltip } from "./action-tooltip";
import { Button } from "@/components/ui/button";

export function IconAction({
  label,
  variant = "ghost",
  size = "icon-sm",
  ...button
}: { label: string } & ComponentProps<typeof Button>) {
  return (
    <ActionTooltip label={label}>
      <Button variant={variant} size={size} aria-label={label} {...button} />
    </ActionTooltip>
  );
}
