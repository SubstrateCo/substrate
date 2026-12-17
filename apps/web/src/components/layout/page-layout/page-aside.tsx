import { useLayoutEffect, useState, type ComponentProps } from "react";

import { pagePanelId, usePageLayout } from "./page-layout-context";
import { ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { preferences } from "@/lib/device-preferences";
import { cva } from "class-variance-authority";

const width = { default: "40%", min: 300, max: "65%" };

const asideVariants = cva(
  "absolute right-0 z-10 flex min-h-0 min-w-0 flex-col bg-surface shadow-raised",
  {
    variants: {
      overlay: {
        true: "inset-y-0 w-full border-l lg:w-2/5 lg:max-w-xl",
        false: "inset-0 lg:static lg:h-full lg:flex-1 lg:shadow-none",
      },
      animate: {
        true: "duration-200 ease-out motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-2",
      },
    },
  },
);

export function PageAside({
  overlay = false,
  animate = true,
  "aria-label": label,
  ...props
}: Omit<ComponentProps<"aside">, "className" | "style"> & {
  "aria-label": string;
  overlay?: boolean;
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
  if (overlay) {
    return (
      <aside
        {...props}
        data-slot="page-aside"
        aria-label={label}
        className={asideVariants({ overlay, animate })}
        style={undefined}
      />
    );
  }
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
          className={asideVariants({ overlay, animate })}
          style={undefined}
        />
      </ResizablePanel>
    </>
  );
}
