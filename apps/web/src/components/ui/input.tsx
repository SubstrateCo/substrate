import * as React from "react";

import { cn } from "cn";

function Input({ type, ...props }: Omit<React.ComponentProps<"input">, "className" | "style">) {
  return (
    <input
      type={type}
      data-slot="input"
      {...props}
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-[border-color,box-shadow] duration-150 ease-linear outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive focus-visible:aria-invalid:ring-destructive/20 data-[slot=input-group-control]:flex-1 data-[slot=input-group-control]:rounded-none data-[slot=input-group-control]:border-0 data-[slot=input-group-control]:bg-transparent data-[slot=input-group-control]:shadow-none data-[slot=input-group-control]:ring-0 data-[slot=input-group-control]:focus-visible:ring-0 data-[slot=input-group-control]:disabled:bg-transparent data-[slot=input-group-control]:disabled:opacity-100 data-[slot=input-group-control]:aria-invalid:ring-0 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive dark:focus-visible:aria-invalid:ring-destructive/40 data-[slot=input-group-control]:dark:bg-transparent data-[slot=input-group-control]:dark:disabled:bg-transparent",
      )}
      style={undefined}
    />
  );
}

export { Input };
