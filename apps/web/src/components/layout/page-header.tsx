import { useContext, type ReactNode } from "react";

import { MobileWorkspaceControls } from "./mobile-workspace-controls";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import { ArrowLeft } from "lucide-react";
import { Slot } from "radix-ui";

export function BackLink({ children }: { children: ReactNode }) {
  return (
    <Button variant="link" size="sm" className="-ml-1.5" asChild>
      <ArrowLeft aria-hidden="true" data-icon="inline-start" />
      <Slot.Slottable>{children}</Slot.Slottable>
    </Button>
  );
}

const pageHeaderVariants = cva("flex shrink-0 justify-between gap-x-4", {
  variants: {
    variant: {
      page: "flex-wrap items-start gap-y-2",
      pane: "h-12 items-center gap-2 px-4",
    },
    bordered: { true: "", false: "" },
  },
  compoundVariants: [{ variant: "pane", bordered: true, className: "border-b" }],
  defaultVariants: { variant: "page", bordered: true },
});

const pageHeaderTitleBlockVariants = cva("min-w-0", {
  variants: {
    variant: {
      // On phones a short title keeps its actions beside it; a long one still wraps them below.
      page: "flex-1 basis-60 space-y-1 max-sm:basis-auto",
      pane: "flex items-center gap-2",
    },
  },
  defaultVariants: { variant: "page" },
});

const pageHeaderTitleVariants = cva("min-w-0", {
  variants: {
    variant: {
      page: "wrap-anywhere",
      pane: "flex items-center gap-2 truncate [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
    },
    withIcon: { true: "", false: "" },
  },
  compoundVariants: [{ variant: "page", withIcon: true, className: "flex items-center gap-2" }],
  defaultVariants: { variant: "page", withIcon: false },
});

const pageHeaderTitleTextVariants = cva("", {
  variants: {
    variant: {
      page: "min-w-0",
      pane: "truncate",
    },
  },
  defaultVariants: { variant: "page" },
});

const pageHeaderActionsVariants = cva("flex items-center", {
  variants: {
    variant: {
      page: "max-w-full min-w-0 flex-wrap gap-2",
      pane: "shrink-0 gap-0.5",
    },
  },
  defaultVariants: { variant: "page" },
});

export function PageHeader({
  title,
  description,
  icon,
  actions,
  mobileSearch,
  variant = "page",
  bordered = true,
  className,
  leading,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  mobileSearch?: boolean;
  variant?: NonNullable<VariantProps<typeof pageHeaderVariants>["variant"]>;
  bordered?: boolean;
  className?: string;
  leading?: ReactNode;
}) {
  const page = variant === "page";
  const search = useContext(MobileWorkspaceControls).search;
  return (
    <header
      data-slot="page-header"
      className={cn(pageHeaderVariants({ variant, bordered }), className)}
    >
      {leading}
      <div className={cn(pageHeaderTitleBlockVariants({ variant }), leading && "flex-1")}>
        <Heading
          level={1}
          variant={page ? "page" : "title"}
          className={pageHeaderTitleVariants({ variant, withIcon: Boolean(icon) })}
        >
          {icon}
          <span className={pageHeaderTitleTextVariants({ variant })}>{title}</span>
        </Heading>
        {page && description && (
          <p className="text-sm wrap-anywhere text-muted-foreground">{description}</p>
        )}
      </div>
      {(actions || (mobileSearch && search)) && (
        <div className={pageHeaderActionsVariants({ variant })}>
          {mobileSearch && search}
          {actions}
        </div>
      )}
    </header>
  );
}
