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
} & Pick<ComponentProps<typeof Button>, "aria-label" | "disabled" | "onPointerEnter" | "type">) {
  return (
    <ActionTooltip label={label}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size={size}
          touchTarget={size === "icon-xs" ? "coarse-square" : undefined}
          aria-label={label}
          {...button}
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
    </ActionTooltip>
  );
}
