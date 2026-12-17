import * as React from "react";

import { cn } from "cn";

function Alert(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="alert"
      role="alert"
      {...props}
      className={cn(
        "group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4",
        "bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[svg]:text-current",
        "p-3",
        "border-destructive/20 bg-destructive/5",
      )}
      style={undefined}
    />
  );
}

function AlertDescription(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      data-slot="alert-description"
      {...props}
      className="min-w-0 text-sm wrap-anywhere text-balance text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4"
      style={undefined}
    />
  );
}

export { Alert, AlertDescription };
