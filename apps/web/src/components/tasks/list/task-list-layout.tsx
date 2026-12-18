import type { ComponentProps, ReactNode, RefCallback } from "react";

import { rowStateVariants } from "@/components/layout/row-state";
import { cn } from "cn";

export function TaskGroupHeaderLayout({ children }: { children: ReactNode }) {
  return (
    <div className="group/header flex h-9 items-center gap-1 border-b px-4 md:px-6">{children}</div>
  );
}

const taskRowClassName =
  "flex min-h-11 items-center gap-1 px-4 text-sm md:px-6 @md:h-9 @md:min-h-9 @md:pr-6 @md:pl-11";
export const taskRowContentClassName =
  "flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1 pl-1 @md:h-full @md:min-h-0 @md:gap-3 @md:py-0";
export const taskRowDueDateClassName =
  "hidden w-16 shrink-0 justify-end text-xs text-muted-foreground @sm:flex";
const taskRowAssigneeClassName = "ml-2 flex w-6 shrink-0 justify-center";

type TaskRowProps = Omit<ComponentProps<"li">, "children" | "ref"> & {
  as?: "li" | "div";
  ref?: RefCallback<HTMLElement>;
  selected?: boolean;
  leading: ReactNode;
  children: ReactNode;
  meta?: ReactNode;
  trailing: ReactNode;
};

/** Shared row chrome for active, archived, drag-preview, and skeleton task rows. */
export function TaskRowShell({
  as = "li",
  ref,
  selected,
  className,
  leading,
  children,
  meta,
  trailing,
  ...props
}: TaskRowProps) {
  const rowClassName = cn(
    taskRowClassName,
    selected !== undefined && [
      rowStateVariants({ selected }),
      !selected && "has-focus-visible:bg-row-hover",
    ],
    className,
  );
  const content = (
    <>
      {leading}
      {children}
      {meta}
      <span className={taskRowAssigneeClassName}>{trailing}</span>
    </>
  );
  if (as === "div")
    return (
      <div
        ref={ref}
        data-selected={selected || undefined}
        className={rowClassName}
        aria-hidden={props["aria-hidden"]}
      >
        {content}
      </div>
    );
  return (
    <li ref={ref} data-selected={selected || undefined} className={rowClassName} {...props}>
      {content}
    </li>
  );
}
