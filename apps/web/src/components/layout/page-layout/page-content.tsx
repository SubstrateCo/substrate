import type { ComponentProps } from "react";

import { pagePanelId, usePageLayout } from "./page-layout-context";
import { PageBody } from "@/components/layout/page-layout/page-body";
import { ResizablePanel } from "@/components/ui/resizable";
import { cva } from "class-variance-authority";

const minWidth = 320;

const contentVariants = cva("@container flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", {
  variants: {
    hasAside: { true: "lg:h-full", false: "md:h-full" },
    mobileView: { sidebar: "max-md:hidden", content: "" },
  },
});

type PageContentProps = Omit<ComponentProps<"div">, "className" | "style"> &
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
  children,
  ...props
}: PageContentProps) {
  const layout = usePageLayout("PageContent");
  const covered = layout.hasAside && layout.asideCovers;
  return (
    <ResizablePanel
      id={pagePanelId(layout.id, "content")}
      elementRef={(element) => layout.registerPane("content", element)}
      minSize={minWidth}
    >
      <div
        {...props}
        data-slot="page-content"
        data-page-outlet={layout.depth === 0 ? "" : undefined}
        inert={covered || undefined}
        aria-hidden={covered || undefined}
        className={contentVariants({ hasAside: layout.hasAside, mobileView: layout.mobileView })}
        style={undefined}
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
