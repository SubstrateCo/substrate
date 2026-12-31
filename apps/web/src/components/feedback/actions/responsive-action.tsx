import type { ComponentProps, ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { useMinWidth } from "@/hooks/media/use-media-query";

/**
 * Renders a labelled `Button` on wider screens and collapses to an `IconAction` with tooltip on
 * narrow viewports, eliminating duplicated mobile/desktop action button trees.
 */
export function ResponsiveAction({
  label,
  icon,
  variant = "outline",
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "variant" | "size"> & {
  label: string;
  icon: ReactNode;
  variant?: ComponentProps<typeof Button>["variant"];
}) {
  const expanded = useMinWidth("md");
  if (!expanded) {
    return (
      <IconAction label={label} variant="ghost" {...props}>
        {icon}
      </IconAction>
    );
  }
  return (
    <Button variant={variant} size="sm" {...props}>
      {icon}
      {label}
    </Button>
  );
}
