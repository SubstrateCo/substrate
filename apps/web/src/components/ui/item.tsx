import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

const itemVariants = cva(
  "group/item flex w-full rounded-lg border text-sm transition-colors duration-100 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 [a]:transition-colors [a]:hover:bg-row-hover",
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
      alignment: {
        center: "items-center",
        start: "items-start",
      },
      wrap: {
        always: "flex-wrap",
        never: "flex-nowrap",
        small: "flex-wrap sm:flex-nowrap",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      alignment: "center",
      wrap: "always",
    },
  },
);

function Item({
  variant = "default",
  size = "default",
  alignment = "center",
  wrap = "always",
  mediaSize = "default",
  mediaAlignment = "auto",
  asChild = false,
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof itemVariants> & {
    asChild?: boolean;
    mediaSize?: "default" | "compact" | "preview";
    mediaAlignment?: "auto" | "center";
  }) {
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp
      data-slot="item"
      data-variant={variant}
      data-size={size}
      {...props}
      data-media-size={mediaSize}
      data-media-alignment={mediaAlignment}
      className={itemVariants({ variant, size, alignment, wrap })}
      style={undefined}
    />
  );
}

const itemMediaVariants = cva(
  "flex shrink-0 items-center justify-center gap-2 group-data-[media-alignment=auto]/item:group-has-data-[slot=item-description]/item:translate-y-0.5 group-data-[media-alignment=auto]/item:group-has-data-[slot=item-description]/item:self-start group-data-[media-alignment=center]/item:self-center group-data-[media-size=compact]/item:size-10 group-data-[media-size=preview]/item:h-20 group-data-[media-size=preview]/item:w-28 [&_svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        icon: "[&_svg:not([class*='size-'])]:size-4",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function ItemMedia({
  variant = "default",
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof itemMediaVariants>) {
  return (
    <div
      {...props}
      data-slot="item-media"
      data-variant={variant}
      className={itemMediaVariants({ variant })}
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

function ItemActions(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      {...props}
      data-slot="item-actions"
      className="flex items-center gap-2"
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
