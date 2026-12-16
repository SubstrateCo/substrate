import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

const alertVariants = cva(
  "group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground",
        destructive:
          "bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[svg]:text-current",
        success: "border-success/20 bg-success/5 text-success",
      },
      presentation: {
        default: "",
        inline: "p-3",
      },
    },
    compoundVariants: [
      {
        variant: "destructive",
        presentation: "inline",
        className: "border-destructive/20 bg-destructive/5",
      },
    ],
    defaultVariants: {
      variant: "default",
    },
  },
);

function Alert({
  variant,
  presentation,
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      {...props}
      className={cn(alertVariants({ variant, presentation }))}
      style={undefined}
    />
  );
}

function AlertDescription(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="alert-description"
      {...props}
      className="min-w-0 text-sm text-balance wrap-anywhere text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4"
      style={undefined}
    />
  );
}

export { Alert, AlertDescription };
