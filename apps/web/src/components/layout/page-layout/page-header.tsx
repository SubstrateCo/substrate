import { useContext, type ReactNode } from "react";

import { MobileWorkspaceControls } from "@/components/layout/workspace/mobile-workspace-controls";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { cn } from "cn";
import { ArrowLeft } from "lucide-react";
import { Slot } from "radix-ui";

export function BackLink({ children }: { children: ReactNode }) {
  return (
    <span className="-ml-1.5 inline-flex shrink-0">
      <Button variant="link" size="sm" asChild>
        <ArrowLeft aria-hidden="true" data-icon="inline-start" />
        <Slot.Slottable>{children}</Slot.Slottable>
      </Button>
    </span>
  );
}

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
  variant?: "page" | "pane";
  bordered?: boolean;
  className?: string;
  leading?: ReactNode;
}) {
  const page = variant === "page";
  const search = useContext(MobileWorkspaceControls).search;
  return (
    <header
      data-slot="page-header"
      className={cn(
        "flex shrink-0 justify-between",
        page ? "flex-wrap items-start gap-x-4 gap-y-2" : "h-12 items-center gap-2 px-4",
        !page && bordered && "border-b",
        className,
      )}
    >
      {leading}
      <div
        className={cn(
          "min-w-0",
          // On phones a short title keeps its actions beside it; a long one still wraps them below.
          page ? "flex-1 basis-60 space-y-1 max-sm:basis-auto" : "flex items-center gap-2",
          leading && "flex-1",
        )}
      >
        <div className={cn("min-w-0", page && "wrap-anywhere")}>
          <Heading level={1} variant={page ? "page" : "title"}>
            <span
              className={cn(
                "min-w-0",
                !page && "flex items-center gap-2 truncate",
                page && Boolean(icon) && "flex items-center gap-2",
              )}
            >
              {icon}
              <span className={page ? "min-w-0" : "truncate"}>{title}</span>
            </span>
          </Heading>
        </div>
        {page && description && (
          <p className="text-sm wrap-anywhere text-muted-foreground">{description}</p>
        )}
      </div>
      {(actions || (mobileSearch && search)) && (
        <div
          className={cn(
            "flex items-center",
            page ? "max-w-full min-w-0 flex-wrap gap-2" : "shrink-0 gap-0.5",
          )}
        >
          {mobileSearch && search}
          {actions}
        </div>
      )}
    </header>
  );
}
