import type { ComponentProps, ReactNode, RefCallback } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { rowStateVariants } from "@/components/layout/row-state";
import { Button } from "@/components/ui/button";
import { cn } from "cn";
import { Archive, Columns3, ListTodo, Plus } from "lucide-react";

export const taskViews = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
] as const;

export function EmptyTaskList({
  archivedCount,
  onCreate,
  onShowArchived,
  description,
}: {
  archivedCount: number;
  onCreate?: () => void;
  onShowArchived?: () => void;
  description?: string;
}) {
  if (archivedCount)
    description =
      archivedCount === 1
        ? "The only task in this project is archived."
        : `All ${archivedCount} tasks in this project are archived.`;
  return (
    <ContentNotice
      icon={archivedCount ? Archive : ListTodo}
      title={archivedCount ? "No active tasks" : "No tasks yet"}
      description={description}
      action={
        onCreate ? (
          <Button onClick={() => onCreate()}>
            <Plus aria-hidden />
            New task
          </Button>
        ) : (
          !!archivedCount &&
          onShowArchived && (
            <Button variant="outline" onClick={onShowArchived}>
              View archived tasks
            </Button>
          )
        )
      }
    />
  );
}

export const taskRowContentClassName =
  "flex min-h-11 min-w-0 flex-1 items-center gap-2 py-1 pl-1 @md:h-full @md:min-h-0 @md:gap-3 @md:py-0";
export const taskRowDueDateClassName =
  "hidden w-16 shrink-0 justify-end text-xs text-muted-foreground @sm:flex";

export function TaskGroupHeaderLayout({ children }: { children: ReactNode }) {
  return <div className="group/header flex h-8 items-center gap-1 px-4 md:px-6">{children}</div>;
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
