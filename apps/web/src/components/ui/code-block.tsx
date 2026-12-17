import * as React from "react";

import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";

const codeBlockVariants = cva(
  "group/code-block relative flex w-full min-w-0 flex-col overflow-hidden rounded-lg text-sm has-[>[data-slot=code-block-content]:focus-visible]:ring-3 has-[>[data-slot=code-block-content]:focus-visible]:ring-ring/50 data-[size=sm]:text-xs",
  {
    variants: {
      variant: {
        default: "bg-inset text-foreground",
        muted: "bg-inset text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function CodeBlock({
  variant = "default",
  size = "default",
  wrap = false,
  viewport = "unlimited",
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof codeBlockVariants> & {
    size?: "default" | "sm";
    wrap?: boolean;
    viewport?: "unlimited" | "compact" | "medium" | "expanded" | "log";
  }) {
  return (
    <div
      data-slot="code-block"
      data-variant={variant}
      data-size={size}
      {...props}
      data-wrap={wrap || undefined}
      data-viewport={viewport}
      className={codeBlockVariants({ variant })}
      style={undefined}
    />
  );
}

function CodeBlockContent({
  children,
  ...props
}: Omit<React.ComponentProps<"pre">, "className" | "style">) {
  return (
    <pre
      data-slot="code-block-content"
      dir="ltr"
      tabIndex={0}
      {...props}
      className={cn(
        "min-h-0 min-w-0 overflow-auto px-3 py-3 text-start font-mono leading-relaxed outline-none group-data-wrap/code-block:wrap-break-word group-data-wrap/code-block:whitespace-pre-wrap group-data-[size=sm]/code-block:px-2.5 group-data-[size=sm]/code-block:py-2.5 group-data-[viewport=compact]/code-block:max-h-40 group-data-[viewport=expanded]/code-block:max-h-64 group-data-[viewport=log]/code-block:max-h-72 group-data-[viewport=log]/code-block:min-h-32 group-data-[viewport=medium]/code-block:max-h-48",
      )}
      style={undefined}
    >
      <code
        data-slot="code-block-code"
        className="grid min-h-lh min-w-max content-start group-data-wrap/code-block:min-w-0"
      >
        {children}
      </code>
    </pre>
  );
}

export { CodeBlock, CodeBlockContent };
