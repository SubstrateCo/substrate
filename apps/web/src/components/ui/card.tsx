import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

const cardVariants = cva(
  "group/card flex flex-col overflow-hidden rounded-xl border border-border bg-card text-sm text-card-foreground shadow-surface has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
  {
    variants: {
      size: {
        default: "gap-6 py-6",
        sm: "gap-4 py-4",
      },
    },
    defaultVariants: { size: "default" },
  },
);

function Card({
  size = "default",
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> & VariantProps<typeof cardVariants>) {
  return (
    <div
      data-slot="card"
      data-size={size}
      {...props}
      className={cn(cardVariants({ size }))}
      style={undefined}
    />
  );
}

function CardHeader(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card-header"
      {...props}
      className="group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-6 group-data-[size=sm]/card:px-4 has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-6 group-data-[size=sm]/card:[.border-b]:pb-4"
      style={undefined}
    />
  );
}

function CardTitle(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card-title"
      {...props}
      className="font-heading text-base leading-snug font-medium group-data-[size=sm]/card:text-sm"
      style={undefined}
    />
  );
}

function CardDescription(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card-description"
      {...props}
      className="text-sm text-muted-foreground"
      style={undefined}
    />
  );
}

function CardContent(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="card-content"
      {...props}
      className="px-6 group-data-[size=sm]/card:px-4"
      style={undefined}
    />
  );
}

export { Card, CardHeader, CardTitle, CardDescription, CardContent };
