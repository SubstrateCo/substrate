import type { MouseEventHandler, ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { cn } from "cn";

export const actionRow = "group/row";

export function RowActions({
  label,
  alwaysVisible = false,
  revealGroup = "row",
  floating = false,
  className,
  children,
}: {
  label: string;
  alwaysVisible?: boolean;
  revealGroup?: "row" | "section";
  floating?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex shrink-0 items-center gap-0.5",
        floating && "rounded-md bg-surface shadow-surface",
        !alwaysVisible &&
          "opacity-0 transition-opacity duration-150 has-aria-expanded:opacity-100 motion-reduce:transition-none any-pointer-coarse:opacity-100",
        !alwaysVisible &&
          (revealGroup === "section"
            ? "group-focus-within/section:opacity-100 group-hover/section:opacity-100"
            : "group-focus-within/row:opacity-100 group-hover/row:opacity-100"),
        className,
      )}
    >
      {children}
    </div>
  );
}

export function RowAction({
  label,
  destructive = false,
  disabled,
  onClick,
  children,
}: {
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  onClick: MouseEventHandler<HTMLButtonElement>;
  children: ReactNode;
}) {
  return (
    <IconAction
      type="button"
      variant={destructive ? "destructive-ghost" : "ghost"}
      label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </IconAction>
  );
}
