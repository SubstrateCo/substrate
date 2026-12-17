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
  ...props
}: Omit<React.ComponentProps<"div">, "className" | "style"> &
  VariantProps<typeof codeBlockVariants> & { size?: "default" | "sm" }) {
  return (
    <div
      data-slot="code-block"
      data-variant={variant}
      data-size={size}
      {...props}
      className={codeBlockVariants({ variant })}
      style={undefined}
    />
  );
}

const codeBlockViewportClasses = {
  unlimited: "",
  compact: "max-h-40",
  medium: "max-h-48",
  expanded: "max-h-64",
  log: "max-h-72 min-h-32",
};

function CodeBlockContent({
  children,
  wrap = false,
  viewport = "unlimited",
  ...props
}: Omit<React.ComponentProps<"pre">, "className" | "style"> & {
  wrap?: boolean;
  viewport?: "unlimited" | "compact" | "medium" | "expanded" | "log";
}) {
  return (
    <pre
      data-slot="code-block-content"
      data-wrap={wrap || undefined}
      dir="ltr"
      tabIndex={0}
      {...props}
      className={cn(
        "min-h-0 min-w-0 overflow-auto px-3 py-3 text-start font-mono leading-relaxed outline-none group-data-[size=sm]/code-block:px-2.5 group-data-[size=sm]/code-block:py-2.5 data-wrap:wrap-break-word data-wrap:whitespace-pre-wrap",
        codeBlockViewportClasses[viewport],
      )}
      style={undefined}
    >
      <code
        data-slot="code-block-code"
        className="grid min-h-lh min-w-max content-start in-data-wrap:min-w-0"
      >
        {children}
      </code>
    </pre>
  );
}

export { CodeBlock, CodeBlockContent };
