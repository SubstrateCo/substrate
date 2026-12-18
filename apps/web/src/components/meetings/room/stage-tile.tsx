import type { ComponentPropsWithoutRef, ReactNode } from "react";

import { cn } from "cn";

const tilePill =
  "pointer-events-none max-w-full truncate rounded-md bg-surface/85 px-2 py-0.5 text-xs font-medium text-foreground backdrop-blur-sm";

const tileHoverAction =
  "opacity-0 transition-opacity duration-150 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100 motion-reduce:transition-none any-pointer-coarse:opacity-100";

/** Shared rounded media tile with overlaid label pill and optional corner action. */
export function StageTile({
  label,
  action,
  hoverAction = false,
  highlighted = false,
  fill = false,
  children,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<"div">, "children"> & {
  label: ReactNode;
  action?: ReactNode;
  hoverAction?: boolean;
  highlighted?: boolean;
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      {...props}
      className={cn(
        "group/tile relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border",
        fill ? "flex-1" : "h-full w-full",
        highlighted && "border-primary ring-1 ring-primary",
        className,
      )}
    >
      <div className="@container relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-inset [&_video]:h-full [&_video]:w-full [&_video]:object-contain">
        {children}
      </div>
      <div className="pointer-events-none absolute inset-x-2 bottom-2 z-10 flex items-end gap-2">
        <span className={cn(tilePill, "min-w-0")}>{label}</span>
        {action && (
          <span
            className={cn(
              "pointer-events-auto ml-auto rounded-md bg-surface/85 text-foreground backdrop-blur-sm",
              hoverAction && tileHoverAction,
            )}
          >
            {action}
          </span>
        )}
      </div>
    </div>
  );
}
