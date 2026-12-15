import type { ComponentProps, ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useOpenedOnce } from "@/hooks/use-opened-once";

export function ActionTooltip({
  label,
  children,
  ...content
}: { label: ReactNode; children: ReactNode } & ComponentProps<typeof TooltipContent>) {
  const [opened, onOpenChange] = useOpenedOnce();
  return (
    <Tooltip onOpenChange={onOpenChange}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {opened && (
        <TooltipContent className="pointer-coarse:sr-only" {...content}>
          {label}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
