import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

const itemVariants = cva(
  "group/item flex w-full flex-wrap items-center rounded-lg border text-sm transition-colors duration-100 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [a]:transition-colors [a]:hover:bg-row-hover",
  {
    variants: {
      variant: {
        default: "border-transparent",
        outline: "border-border",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Item({
  variant = "default",
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> & VariantProps<typeof itemVariants>) {
  return (
    <div
      data-slot="item"
      data-variant={variant}
      data-size="default"
      {...props}
      className={cn(itemVariants({ variant }), "gap-2.5 px-3 py-2.5")}
      style={undefined}
    />
  );
}

function ItemContent(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="item-content"
      {...props}
      className="flex flex-1 flex-col gap-1 [&+[data-slot=item-content]]:flex-none"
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
      className="line-clamp-2 text-left text-sm leading-normal font-normal text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary"
      style={undefined}
    />
  );
}

export { Item, ItemContent, ItemTitle, ItemDescription };
