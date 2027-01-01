import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { Label as LabelPrimitive } from "radix-ui";

const labelVariants = cva(
  "flex items-center gap-2 text-sm leading-none font-medium select-none group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "",
        caption: "text-xs font-normal text-muted-foreground",
        field: [
          "group/field-label peer/field-label w-fit leading-snug group-data-[disabled=true]/field:opacity-50 has-data-checked:border-ring has-data-checked:bg-row-selected has-[>[data-slot=field]]:rounded-lg has-[>[data-slot=field]]:border has-[>[data-slot=field]]:not-has-data-checked:not-has-[:disabled,[data-disabled]]:hover:bg-row-hover has-[>[data-slot=field]]:has-focus-visible:border-ring has-[>[data-slot=field]]:has-focus-visible:ring-3 has-[>[data-slot=field]]:has-focus-visible:ring-ring/50 *:data-[slot=field]:p-2.5",
          "has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col",
        ],
        row: "h-11 cursor-pointer rounded-md px-2 font-normal transition-colors hover:bg-row-hover md:h-8",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function Label({
  variant,
  ...props
}: Omit<React.ComponentProps<typeof LabelPrimitive.Root>, "className" | "style"> &
  VariantProps<typeof labelVariants>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      {...props}
      className={cn(labelVariants({ variant }))}
      style={undefined}
    />
  );
}

export { Label };
