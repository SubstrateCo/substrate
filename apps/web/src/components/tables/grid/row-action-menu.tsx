import { useState } from "react";

import type { NamedAction } from "../named-behavior";
import type { DataRow } from "../types";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Zap } from "lucide-react";
import { toast } from "sonner";

export function RowActionMenu({
  row,
  actions,
  onApply,
}: {
  row: DataRow;
  actions: NamedAction[];
  onApply: (row: DataRow, actionId: string) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <DropdownMenu>
      <MoreActionsTrigger label="Apply action" disabled={pending} />
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.id}
            disabled={pending}
            onSelect={() => {
              setPending(true);
              void (async () => {
                try {
                  await onApply(row, action.id);
                } catch (error) {
                  toast.error(
                    error instanceof Error
                      ? actionErrorMessage(error, "The action could not be applied.")
                      : "The action could not be applied.",
                  );
                } finally {
                  setPending(false);
                }
              })();
            }}
          >
            <Zap aria-hidden="true" />
            {action.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
