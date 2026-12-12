import type { ComponentProps, Ref } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Ellipsis } from "lucide-react";

export function MoreActionsTrigger({
  triggerRef,
  label = "More actions",
  size = "icon-sm",
  ...button
}: {
  triggerRef?: Ref<HTMLButtonElement>;
  label?: string;
  size?: "icon" | "icon-sm" | "icon-xs";
} & Pick<ComponentProps<typeof Button>, "aria-label" | "onPointerEnter" | "type">) {
  return (
    <ActionTooltip label={label}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size={size}
          aria-label={label}
          className={
            size === "icon-xs"
              ? "pointer-coarse:size-9 [&_svg:not([class*='size-'])]:size-3.5"
              : undefined
          }
          {...button}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
    </ActionTooltip>
  );
}
