import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Slot } from "radix-ui";

const itemVariants = cva(
  "group/item flex w-full flex-wrap items-center rounded-lg border text-sm transition-colors duration-100 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [a]:transition-colors [a]:hover:bg-row-hover",
  {
    variants: {
      variant: {
        default: "border-transparent",
        outline: "border-border",
      },
      size: {
        default: "gap-2.5 px-3 py-2.5",
        xs: "gap-2 px-2.5 py-2 in-data-[slot=dropdown-menu-content]:p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Item({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: Omit<React.ComponentProps<"div">, "style"> &
  VariantProps<typeof itemVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp
      data-slot="item"
      data-variant={variant}
      data-size={size}
      className={cn(itemVariants({ variant, size, className }))}
      {...props}
      style={undefined}
    />
  );
}

const itemMediaVariants = cva(
  "flex shrink-0 items-center justify-center gap-2 [&_svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        icon: "[&_svg:not([class*='size-'])]:size-4",
      },
      size: {
        default: "",
        compact: "size-10",
        preview: "h-20 w-28",
      },
      alignment: {
        auto: "group-has-data-[slot=item-description]/item:translate-y-0.5 group-has-data-[slot=item-description]/item:self-start",
        center: "self-center",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      alignment: "auto",
    },
  },
);

function ItemMedia({
  variant = "default",
  size = "default",
  alignment = "auto",
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof itemMediaVariants>) {
  return (
    <div
      {...props}
      data-slot="item-media"
      data-variant={variant}
      data-size={size}
      data-alignment={alignment}
      className={itemMediaVariants({ variant, size, alignment })}
      style={undefined}
    />
  );
}

function ItemContent(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      {...props}
      data-slot="item-content"
      className="flex min-w-0 flex-1 flex-col gap-1 group-data-[size=xs]/item:gap-0 [&+[data-slot=item-content]]:flex-none"
      style={undefined}
    />
  );
}

function ItemTitle(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      {...props}
      data-slot="item-title"
      className="line-clamp-1 flex w-fit items-center gap-2 text-sm leading-snug font-medium underline-offset-4"
      style={undefined}
    />
  );
}

function ItemDescription(props: Omit<React.ComponentProps<"p">, "className" | "style">) {
  return (
    <p
      {...props}
      data-slot="item-description"
      className="line-clamp-2 text-left text-sm leading-normal font-normal text-muted-foreground group-data-[size=xs]/item:text-xs [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary"
      style={undefined}
    />
  );
}

function ItemActions({ className, ...props }: Omit<React.ComponentProps<"div">, "style">) {
  return (
    <div
      data-slot="item-actions"
      className={cn("flex items-center gap-2", className)}
      {...props}
      style={undefined}
    />
  );
}

function ItemFooter(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      {...props}
      data-slot="item-footer"
      className="flex basis-full items-center justify-between gap-2"
      style={undefined}
    />
  );
}

export { Item, ItemMedia, ItemContent, ItemActions, ItemTitle, ItemDescription, ItemFooter };
