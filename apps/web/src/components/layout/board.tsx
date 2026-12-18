import { useId, type ComponentProps, type ReactNode, type Ref } from "react";

import { ContentNotice } from "../feedback/content-notice";
import { rowStateVariants } from "./row-state";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Heading } from "@/components/ui/heading";
import { cva } from "class-variance-authority";
import { cn } from "cn";
import { Plus } from "lucide-react";

const boardVariants = cva("flex min-h-0 w-full max-w-full min-w-0 flex-1 gap-4", {
  variants: {
    scroll: { board: "overflow-x-auto overscroll-x-contain", parent: "" },
  },
});

const columnVariants = cva(
  "flex min-h-0 min-w-64 flex-1 flex-col gap-3 rounded-lg p-3 @2xl/board:min-w-0",
  { variants: { isOver: { true: "bg-row-highlight ring-2 ring-ring/50", false: "bg-inset" } } },
);

const cardVariants = cva(
  "group/row relative flex min-w-0 shrink-0 flex-col rounded-lg border bg-surface text-sm transition-colors",
  {
    variants: {
      size: { default: "gap-2 p-3", sm: "gap-1.5 p-2" },
      overlay: { true: "shadow-raised", false: "shadow-surface" },
      dragging: { true: "opacity-40" },
    },
  },
);

export function Board({
  scroll = "board",
  ...props
}: Omit<ComponentProps<"section">, "className" | "style"> & {
  scroll?: "board" | "parent";
}) {
  return <section {...props} className={boardVariants({ scroll })} style={undefined} />;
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
  children?: ReactNode;
}) {
  const labelId = useId();
  return (
    <section ref={ref} aria-labelledby={labelId} className={columnVariants({ isOver })}>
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
  dragging = false,
  children,
  ...props
}: Omit<ComponentProps<"li">, "ref" | "className" | "style"> & {
  ref?: Ref<HTMLLIElement>;
  size?: "default" | "sm";
  selected?: boolean;
  overlay?: boolean;
  dragging?: boolean;
  children: ReactNode;
}) {
  const classes = cn(
    cardVariants({ size, overlay, dragging }),
    rowStateVariants({ selected, hover: !overlay }),
  );
  if (overlay) return <div className={classes}>{children}</div>;
  return (
    <li {...props} ref={ref} className={classes} style={undefined}>
      {children}
    </li>
  );
}

export const boardCardTarget =
  "font-medium wrap-break-word outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/50";
