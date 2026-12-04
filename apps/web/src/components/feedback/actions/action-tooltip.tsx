import type { ComponentProps, ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function ActionTooltip({
  label,
  children,
  ...content
}: { label: ReactNode; children: ReactNode } & ComponentProps<typeof TooltipContent>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent {...content}>{label}</TooltipContent>
    </Tooltip>
  );
}
