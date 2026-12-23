import type { ReactNode } from "react";

import { RowActions } from "@/components/layout/actions/row-actions";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Heading } from "@/components/ui/heading";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";

/** The shared channel and record group layout, including the selected row while folded. */
export function SidebarGroup({
  label,
  count,
  countLabel = "items",
  collapsed,
  onOpenChange,
  mobile,
  actions,
  custom,
  pinned,
  children,
}: {
  label: string;
  count: number;
  countLabel?: string;
  collapsed: boolean;
  onOpenChange: (open: boolean) => void;
  mobile?: boolean;
  actions?: ReactNode;
  custom?: boolean;
  pinned?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Collapsible open={!collapsed} onOpenChange={onOpenChange} asChild>
      <section aria-label={label} className="group/section">
        <div className="flex h-7 items-center justify-between gap-1 pr-1 pl-2 max-md:h-12 max-md:pr-0">
          <div className="min-w-0 flex-1">
            <Heading level={2} variant="inherit">
              <span className="-ml-2 inline-grid max-w-full min-w-0 grid-cols-1">
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="disclosure" size={mobile ? "selection" : "xs"}>
                    <span className="truncate">{label}</span>
                    {collapsed && count > 0 && (
                      <span className="font-normal tabular-nums">
                        {count}
                        <span className="sr-only"> {countLabel}</span>
                      </span>
                    )}
                    <ChevronRight
                      aria-hidden="true"
                      className={cn(
                        "transition-transform duration-150 ease-out",
                        !collapsed && "rotate-90",
                      )}
                    />
                  </Button>
                </CollapsibleTrigger>
              </span>
            </Heading>
          </div>
          {custom ? (
            <RowActions label={`${label} actions`} revealGroup="section">
              {actions}
            </RowActions>
          ) : (
            actions
          )}
        </div>
        {pinned && <div className="mt-0.5">{pinned}</div>}
        <CollapsibleContent asChild>
          <div className="-mx-1 -my-0.5">
            <div className="px-1 py-0.5">{children}</div>
          </div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}
