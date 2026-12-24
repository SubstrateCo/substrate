import { useLayoutEffect, useState, type ComponentProps } from "react";

import { pagePanelId, usePageLayout } from "./page-layout-context";
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { preferences } from "@/lib/device-preferences";
import { cva } from "class-variance-authority";

const width = { default: "40%", min: 300, max: "65%" };

const asideVariants = cva(
  "absolute inset-0 z-10 flex min-h-0 min-w-0 flex-col bg-surface shadow-raised md:bg-card lg:static lg:h-full lg:flex-1 lg:shadow-none",
  {
    variants: {
      animate: {
        true: "duration-200 ease-out motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-2",
      },
    },
  },
);

export function PageAside({
  animate = true,
  "aria-label": label,
  ...props
}: Omit<ComponentProps<"aside">, "className" | "style"> & {
  "aria-label": string;
  animate?: boolean;
}) {
  const layout = usePageLayout("PageAside");
  const [saved] = useState(() =>
    preferences.paneWidth({ layoutId: layout.id, pane: "aside" }).read(),
  );
  const { setHasAside } = layout;
  useLayoutEffect(() => {
    setHasAside(true);
    return () => setHasAside(false);
  }, [setHasAside]);
  return (
    <>
      <ResizableHandle aria-label={`Resize ${label.toLowerCase()}`} visibleFrom="lg" />
      <ResizablePanel
        id={pagePanelId(layout.id, "aside")}
        elementRef={(element) => layout.registerPane("aside", element)}
        defaultSize={saved ?? width.default}
        minSize={width.min}
        maxSize={width.max}
        groupResizeBehavior="preserve-pixel-size"
      >
        <aside
          {...props}
          data-slot="page-aside"
          aria-label={label}
          className={asideVariants({ animate })}
          style={undefined}
        />
      </ResizablePanel>
    </>
  );
}
