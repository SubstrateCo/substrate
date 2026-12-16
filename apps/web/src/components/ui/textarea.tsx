import * as React from "react";

import { cn } from "cn";

function Textarea(props: Omit<React.ComponentProps<"textarea">, "className" | "style">) {
  return (
    <textarea
      {...props}
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-[border-color,box-shadow] duration-150 ease-linear outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive focus-visible:aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive dark:focus-visible:aria-invalid:ring-destructive/40",
      )}
      style={undefined}
    />
  );
}

export { Textarea };
