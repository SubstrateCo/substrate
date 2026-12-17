import * as React from "react";

import { Input } from "@/components/ui/input";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

const inputGroupVariants = cva(
  "group/input-group relative flex h-8 w-full min-w-0 items-center rounded-lg border border-input transition-colors outline-none in-data-[slot=combobox-content]:bg-background in-data-[slot=combobox-content]:shadow-none in-data-[slot=combobox-content]:focus-within:border-inherit in-data-[slot=combobox-content]:focus-within:ring-0 has-[[data-slot=input-group-control]:disabled]:bg-input/50 has-[[data-slot=input-group-control]:disabled]:opacity-50 has-[[data-slot=input-group-control]:focus-visible]:border-ring has-[[data-slot=input-group-control]:focus-visible]:ring-3 has-[[data-slot=input-group-control]:focus-visible]:ring-ring/50 has-[[data-slot][aria-invalid=true]]:border-destructive has-[[data-slot][aria-invalid=true]:focus-visible]:ring-destructive/20 has-[>textarea]:h-auto data-[addon-align=block-end]:h-auto data-[addon-align=block-end]:flex-col dark:bg-input/30 dark:has-[[data-slot=input-group-control]:disabled]:bg-input/80 dark:has-[[data-slot][aria-invalid=true]:focus-visible]:ring-destructive/40 data-[addon-align=block-end]:[&>input]:pt-3 data-[addon-align=inline-start]:has-[>[data-slot=input-group-addon]]:[&>input]:pl-1.5",
  {
    variants: {
      variant: {
        default: "",
        composer: "overflow-hidden bg-card dark:bg-card",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

function InputGroup({
  variant = "default",
  addonAlign = "inline-start",
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof inputGroupVariants> & {
    addonAlign?: "inline-start" | "block-end";
  }) {
  return (
    <div
      role="group"
      {...props}
      data-slot="input-group"
      data-variant={variant}
      data-addon-align={addonAlign}
      className={cn(inputGroupVariants({ variant }))}
      style={undefined}
    />
  );
}

function InputGroupAddon(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      role="group"
      onClick={(e) => {
        if (e.target instanceof Element && e.target.closest("button")) {
          return;
        }
        e.currentTarget.parentElement?.querySelector("input")?.focus();
      }}
      {...props}
      data-slot="input-group-addon"
      className="flex h-auto cursor-text items-center justify-center gap-2 py-1.5 text-sm font-medium text-muted-foreground select-none group-data-[addon-align=block-end]/input-group:order-last group-data-[addon-align=block-end]/input-group:w-full group-data-[addon-align=block-end]/input-group:justify-start group-data-[addon-align=block-end]/input-group:px-2.5 group-data-[addon-align=block-end]/input-group:pb-2 group-data-[addon-align=inline-start]/input-group:order-first group-data-[addon-align=inline-start]/input-group:pl-2 group-data-[disabled=true]/input-group:opacity-50 group-data-[addon-align=inline-start]/input-group:has-[>button]:-ml-1 group-data-[addon-align=inline-start]/input-group:has-[>kbd]:-ml-0.5 [&>kbd]:rounded-sm [&>svg:not([class*='size-'])]:size-4"
      style={undefined}
    />
  );
}

function InputGroupInput(props: Omit<React.ComponentProps<"input">, "className" | "style">) {
  return <Input {...props} data-slot="input-group-control" />;
}

export { InputGroup, InputGroupAddon, InputGroupInput };
