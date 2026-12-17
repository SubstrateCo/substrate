import * as React from "react";

import { cva } from "class-variance-authority";
import { cn } from "cn";
import { Tabs as TabsPrimitive } from "radix-ui";

type TabsContentLayout = "default" | "column" | "scroll";

type TabsPresentation = {
  variant: "default" | "line";
  listLayout: "default" | "fill" | "scroll";
  grow: boolean;
  touchTarget?: "phone";
  contentLayout: TabsContentLayout;
  panelLayouts?: Record<string, TabsContentLayout>;
};

const TabsPresentationContext = React.createContext<TabsPresentation>({
  variant: "default",
  listLayout: "default",
  grow: true,
  contentLayout: "default",
});

function Tabs({
  layout = "default",
  variant = "default",
  listLayout = "default",
  grow = true,
  touchTarget,
  contentLayout = "default",
  panelLayouts,
  children,
  ...props
}: Omit<React.ComponentProps<typeof TabsPrimitive.Root>, "className" | "style"> & {
  layout?: "default" | "fill";
} & Partial<TabsPresentation>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      {...props}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        layout === "fill" && "min-h-0 min-w-0 flex-1",
      )}
      style={undefined}
    >
      <TabsPresentationContext.Provider
        value={{ variant, listLayout, grow, touchTarget, contentLayout, panelLayouts }}
      >
        {children}
      </TabsPresentationContext.Provider>
    </TabsPrimitive.Root>
  );
}

const tabsListVariants = cva(
  "group/tabs-list inline-flex items-center rounded-lg p-0.75 text-muted-foreground data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
      layout: {
        default: "w-fit justify-center group-data-horizontal/tabs:h-8",
        fill: "justify-center",
        scroll: "w-fit max-w-full justify-start overflow-x-auto group-data-horizontal/tabs:h-8",
      },
    },
    defaultVariants: {
      variant: "default",
      layout: "default",
    },
  },
);

function TabsList(
  props: Omit<React.ComponentProps<typeof TabsPrimitive.List>, "className" | "style">,
) {
  const { variant, listLayout } = React.useContext(TabsPresentationContext);
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      {...props}
      className={tabsListVariants({ variant, layout: listLayout })}
      style={undefined}
    />
  );
}

function TabsTrigger({
  focusStyle = "ring",
  ...props
}: Omit<React.ComponentProps<typeof TabsPrimitive.Trigger>, "className" | "style"> & {
  focusStyle?: "ring" | "none";
}) {
  const { grow, touchTarget } = React.useContext(TabsPresentationContext);
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      {...props}
      className={cn(
        "relative inline-flex h-full items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 group-data-[variant=default]/tabs-list:text-xs hover:text-foreground disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 dark:text-muted-foreground dark:hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-surface group-data-[variant=line]/tabs-list:data-active:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        grow ? "flex-1" : "flex-none",
        touchTarget === "phone" && "min-w-11 sm:min-w-0",
        focusStyle === "none"
          ? "focus-visible:outline-none"
          : "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:bg-background data-active:text-foreground dark:data-active:text-foreground dark:group-data-[variant=default]/tabs-list:data-active:bg-foreground/12",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:-bottom-1.25 group-data-horizontal/tabs:after:h-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
      )}
      style={undefined}
    />
  );
}

function TabsContent({
  value,
  ...props
}: Omit<React.ComponentProps<typeof TabsPrimitive.Content>, "className" | "style">) {
  const { contentLayout, panelLayouts } = React.useContext(TabsPresentationContext);
  const layout = panelLayouts?.[value] ?? contentLayout;
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      {...props}
      value={value}
      className={cn(
        "flex-1 text-sm outline-none",
        layout === "column" && "flex min-h-0 flex-col",
        layout === "scroll" && "min-h-0 overflow-y-auto",
      )}
      style={undefined}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
