import type { ComponentProps, ReactNode, RefCallback } from "react";

import { rowStateVariants } from "@/components/layout/row-state";
import { cn } from "cn";

export const taskRowContentClassName =
  "flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1 pl-1 @md:h-full @md:min-h-0 @md:gap-3 @md:py-0";
export const taskRowDueDateClassName =
  "hidden w-16 shrink-0 justify-end text-xs text-muted-foreground @sm:flex";

export function TaskGroupHeaderLayout({ children }: { children: ReactNode }) {
  return (
    <div className="group/header flex h-9 items-center gap-1 border-b px-4 md:px-6">{children}</div>
  );
}

type TaskRowProps = Omit<ComponentProps<"li">, "children" | "ref"> & {
  as?: "li" | "div";
  ref?: RefCallback<HTMLElement>;
  selected?: boolean;
  leading: ReactNode;
  children: ReactNode;
  meta?: ReactNode;
  trailing: ReactNode;
};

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
    "flex min-h-11 items-center gap-1 px-4 text-sm md:px-6 @md:h-9 @md:min-h-9 @md:pr-6 @md:pl-11",
    selected !== undefined && [
      rowStateVariants({ selected }),
      !selected && "has-focus-visible:bg-row-hover",
    ],
    className,
  );
  const inner = (
    <>
      {leading}
      {children}
      {meta}
      <span className="ml-2 flex w-6 shrink-0 justify-center">{trailing}</span>
    </>
  );
  return as === "div" ? (
    <div
      ref={ref}
      data-selected={selected || undefined}
      className={rowClassName}
      aria-hidden={props["aria-hidden"]}
    >
      {inner}
    </div>
  ) : (
    <li ref={ref} data-selected={selected || undefined} className={rowClassName} {...props}>
      {inner}
    </li>
  );
}
