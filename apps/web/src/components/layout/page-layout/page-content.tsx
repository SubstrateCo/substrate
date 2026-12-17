import type { ComponentProps } from "react";

import { panelId, usePageLayout } from "./page-layout-context";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { ResizablePanel } from "@/components/ui/resizable";
import { cn } from "cn";

const minWidth = 320;

type PageContentProps = ComponentProps<"div"> &
  (
    | ({ variant: NonNullable<ComponentProps<typeof PageBody>["variant"]> } & Omit<
        ComponentProps<typeof PageBody>,
        "children" | "variant"
      >)
    | { variant?: "layout"; width?: never; scroll?: never; header?: never; footer?: never }
  );

export function PageContent({
  variant = "layout",
  width,
  scroll,
  header,
  footer,
  className,
  children,
  ...props
}: PageContentProps) {
  const layout = usePageLayout("PageContent");
  const covered = layout.hasAside && layout.asideCovers;
  return (
    <ResizablePanel
      id={panelId(layout.id, "content")}
      elementRef={(element) => layout.registerPane("content", element)}
      minSize={minWidth}
    >
      <div
        data-slot="page-content"
        data-page-outlet={layout.depth === 0 ? "" : undefined}
        inert={covered || undefined}
        aria-hidden={covered || undefined}
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
          layout.hasAside ? "lg:h-full" : "md:h-full",
          layout.mobileView === "sidebar" && "max-md:hidden",
          className,
        )}
        {...props}
      >
        {variant !== "layout" ? (
          <PageBody variant={variant} width={width} scroll={scroll} header={header} footer={footer}>
            {children}
          </PageBody>
        ) : (
          children
        )}
      </div>
    </ResizablePanel>
  );
}
