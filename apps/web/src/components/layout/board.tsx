import { useId, type ComponentProps, type ReactNode, type Ref } from "react";

import { ContentNotice } from "../feedback/content-notice";
import { rowStateVariants } from "./row-state";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Heading } from "@/components/ui/heading";
import { cn } from "cn";
import { Plus } from "lucide-react";

export function Board({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "flex min-h-0 w-full max-w-full min-w-0 flex-1 gap-4 overflow-x-auto overscroll-x-contain",
        className,
      )}
      {...props}
    />
  );
}

export function BoardColumn({
  ref,
  label,
  count,
  icon,
  onAdd,
  addLabel,
  listLabel,
  empty,
  isOver = false,
  className,
  children,
}: {
  ref?: Ref<HTMLElement>;
  label: ReactNode;
  count: ReactNode;
  icon?: ReactNode;
  onAdd?: () => void;
  addLabel?: string;
  listLabel: string;
  empty?: string;
  isOver?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const labelId = useId();
  return (
    <section
      ref={ref}
      aria-labelledby={labelId}
      className={cn(
        "flex min-h-0 min-w-64 flex-1 flex-col gap-3 rounded-lg bg-inset p-3",
        isOver && "bg-row-highlight ring-2 ring-ring/50",
        className,
      )}
    >
      <header className="flex h-6 shrink-0 items-center gap-2">
        {icon}
        <div className="min-w-0 flex-1 truncate">
          <Heading level={2} id={labelId}>
            <span className="block truncate">{label}</span>
          </Heading>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        {onAdd && addLabel && (
          <IconAction label={addLabel} size="icon-xs" onClick={onAdd}>
            <Plus aria-hidden="true" />
          </IconAction>
        )}
      </header>
      <ul
        aria-label={listLabel}
        className="-m-1 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-1"
      >
        {children}
        {empty && (
          <li className="flex flex-1 items-center justify-center">
            <ContentNotice variant="inline" title={empty} />
          </li>
        )}
      </ul>
    </section>
  );
}

export function BoardCard({
  ref,
  size = "default",
  selected = false,
  overlay = false,
  className,
  children,
  ...props
}: Omit<ComponentProps<"li">, "ref"> & {
  ref?: Ref<HTMLLIElement>;
  size?: "default" | "sm";
  selected?: boolean;
  overlay?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const classes = cn(
    "relative flex min-w-0 shrink-0 flex-col rounded-lg border bg-surface text-sm shadow-surface transition-colors",
    size === "sm" ? "gap-1.5 p-2" : "gap-2 p-3",
    overlay && "shadow-raised",
    rowStateVariants({ selected, hover: !overlay }),
    className,
  );
  if (overlay) return <div className={classes}>{children}</div>;
  return (
    <li ref={ref} className={classes} {...props}>
      {children}
    </li>
  );
}

export const boardCardTarget =
  "font-medium wrap-break-word outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50";
