import { Link, type LinkProps } from "@tanstack/react-router";

import { useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { PageLayoutContext } from "@/components/layout/page-layout/page-layout-context";
import { MobileWorkspaceControls } from "@/components/layout/workspace/mobile-workspace-controls";
import { MobileRealtimeStatus } from "@/components/realtime/mobile-realtime-status";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Check, ChevronDown } from "lucide-react";

export type MobileSectionItem = {
  key: string;
  label: string;
  link: LinkProps;
  icon?: ReactNode;
  current?: boolean;
};

export function MobileSectionNav({
  label,
  current,
  items,
}: {
  label: string;
  current: string;
  items: readonly MobileSectionItem[];
}) {
  const layout = useContext(PageLayoutContext);
  const { search } = useContext(MobileWorkspaceControls);
  return (
    <nav aria-label={label} className="flex shrink-0 items-center gap-2 border-b bg-surface px-3">
      <div className="grid min-w-0 flex-1 shrink-0 grid-cols-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="selection" aria-label={`${label}: ${current}`}>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate">{current}</span>
              </span>
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {items.map((item) => (
              <DropdownMenuItem key={item.key} asChild>
                <Link {...item.link} aria-current={item.current ? "page" : undefined}>
                  {item.icon}
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.current && <Check aria-hidden="true" />}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <MobileRealtimeStatus />
      {search}
      <div
        ref={layout?.setMobileActions}
        data-slot="mobile-section-actions"
        className="flex items-center gap-0.5 empty:hidden"
      />
    </nav>
  );
}

/**
 * Places the content's tools in the phone section bar, so the content needs no header row of its
 * own. Renders nothing when the page has no section bar, such as on wider screens.
 */
export function MobileSectionActions({ children }: { children: ReactNode }) {
  const target = useContext(PageLayoutContext)?.mobileActions;
  return target ? createPortal(children, target) : null;
}
