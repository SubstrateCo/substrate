import type { Ref } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import { DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Ellipsis } from "lucide-react";

export function MoreActionsTrigger({ triggerRef }: { triggerRef?: Ref<HTMLButtonElement> }) {
  return (
    <ActionTooltip label="More actions">
      <DropdownMenuTrigger asChild>
        <Button ref={triggerRef} variant="ghost" size="icon-sm" aria-label="More actions">
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
    </ActionTooltip>
  );
}
