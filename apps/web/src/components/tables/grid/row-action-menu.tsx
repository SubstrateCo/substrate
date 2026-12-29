import type { NamedAction } from "../named-behavior";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Zap } from "lucide-react";

export function RowActionMenu({
  actions,
  pending,
  onApply,
}: {
  actions: NamedAction[];
  pending: boolean;
  onApply: (actionId: string) => void;
}) {
  return (
    <DropdownMenu>
      <MoreActionsTrigger label="Apply action" disabled={pending} />
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem key={action.id} disabled={pending} onSelect={() => onApply(action.id)}>
            <Zap aria-hidden="true" />
            {action.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
