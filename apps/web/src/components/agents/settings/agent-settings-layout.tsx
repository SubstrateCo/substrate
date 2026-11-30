import { Link, type LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { SidebarNav } from "@/components/layout/page-layout";
import { SettingsPanel } from "@/components/layout/settings-page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";

export type AgentSettingsNavItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  link: LinkProps;
  current: boolean;
};

/** On a phone the sections are a menu, as in the workspace settings. */
function SectionMenu({ nav }: { nav: readonly AgentSettingsNavItem[] }) {
  const current = nav.find((item) => item.current);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="w-full min-w-0 justify-between">
          <span className="truncate">Settings: {current?.label ?? "Choose section"}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {nav.map(({ key, label, icon: Icon, link, current: selected }) => (
          <DropdownMenuItem key={key} asChild>
            <Link {...link} aria-current={selected ? "page" : undefined}>
              <Icon aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {selected && <Check aria-hidden="true" />}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Agent settings fill the agent's pane: sections on the left, the chosen one on the right. A
 * narrower pane shows the sections as a row above it, and a phone as a menu.
 */
export function AgentSettingsLayout({
  nav,
  title,
  description,
  children,
}: {
  nav: readonly AgentSettingsNavItem[];
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Agent settings"
      className="@container/settings flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @3xl/settings:flex-row">
        {/* Padding lines the first section up with the page title, and the menu with the page. */}
        <div className="shrink-0 border-b px-4 py-3 @3xl/settings:w-56 @3xl/settings:border-r @3xl/settings:border-b-0 @3xl/settings:px-3 @3xl/settings:py-6">
          <nav aria-label="Settings sections" className="md:hidden">
            <SectionMenu nav={nav} />
          </nav>
          <div className="max-md:hidden">
            <SidebarNav
              label="Settings sections"
              items={nav}
              listClassName="md:flex-row @3xl/settings:flex-col"
            />
          </div>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 md:p-6 [&_[data-slot=settings-content]]:mx-0">
          <SettingsPanel title={title} description={description}>
            {children}
          </SettingsPanel>
        </div>
      </div>
    </section>
  );
}
