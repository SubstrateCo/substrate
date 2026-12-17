import type { ReactNode } from "react";

import { pageSpacing } from "./page-spacing";
import { cva } from "class-variance-authority";

const frameVariants = cva("flex min-h-0 min-w-0 flex-1 flex-col", {
  variants: {
    variant: { page: pageSpacing.inset, pane: "bg-surface" },
    scroll: {
      page: "overflow-y-auto",
      body: "overflow-hidden",
      content: "overflow-hidden",
    },
  },
});

const columnVariants = cva("flex w-full min-w-0 flex-col", {
  variants: {
    variant: { page: pageSpacing.sections, pane: "" },
    width: { full: "", reading: "mx-auto max-w-4xl" },
    scroll: {
      page: "min-h-full shrink-0",
      body: "min-h-0 flex-1",
      content: "min-h-0 flex-1",
    },
  },
});

export function PageBody({
  variant = "page",
  width = "full",
  scroll: scrollProp,
  header,
  footer,
  children,
}: {
  variant?: "page" | "pane";
  width?: "full" | "reading";
  scroll?: "page" | "body" | "content";
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  // Not a default parameter: a conditional default stops the React Compiler.
  const scroll = scrollProp ?? (variant === "pane" ? "content" : "page");
  return (
    <div data-slot="page-body" className={frameVariants({ variant, scroll })}>
      <div className={columnVariants({ variant, width, scroll })}>
        {header && <div className="shrink-0">{header}</div>}
        {scroll === "body" ? (
          <div data-slot="page-scroll-body" className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <div className={columnVariants({ variant, width: "full", scroll: "page" })}>
              {children}
            </div>
          </div>
        ) : (
          children
        )}
        {footer && <div className="shrink-0">{footer}</div>}
      </div>
    </div>
  );
}

export function PageSection({ children }: { children: ReactNode }) {
  return (
    <div data-slot="page-section" className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      {children}
    </div>
  );
}

export function PageStack({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <section
      data-slot="page-stack"
      aria-label={label}
      className={columnVariants({ variant: "page", width: "full", scroll: "content" })}
    >
      {children}
    </section>
  );
}

export function PageToolbar({ children }: { children: ReactNode }) {
  return (
    <div data-slot="page-toolbar" className="flex shrink-0 flex-wrap items-center gap-2">
      {children}
    </div>
  );
}

export function PageToolbarActions({ children }: { children: ReactNode }) {
  return <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>;
}
