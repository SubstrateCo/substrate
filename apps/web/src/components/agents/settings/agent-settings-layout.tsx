import type { LinkProps } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { SidebarNav } from "@/components/layout/page-layout";
import { Heading } from "@/components/ui/heading";
import type { LucideIcon } from "lucide-react";

export type AgentSettingsNavItem = {
  key: string;
  label: string;
  icon: LucideIcon;
  link: LinkProps;
  current: boolean;
};

/**
 * Agent settings fill the agent's pane: sections on the left, the chosen one on the right. A
 * narrow pane shows the sections as a row above it.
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
        <div className="shrink-0 border-b px-3 py-2 @3xl/settings:w-56 @3xl/settings:border-r @3xl/settings:border-b-0 @3xl/settings:py-4">
          <SidebarNav
            label="Settings sections"
            items={nav}
            listClassName="md:flex-row @3xl/settings:flex-col"
          />
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="grid w-full max-w-3xl min-w-0 gap-6 px-4 py-5 @3xl/settings:px-8 @3xl/settings:py-6">
            <header className="grid min-w-0 gap-1">
              <Heading level={2} variant="page">
                {title}
              </Heading>
              {description && <p className="text-sm text-muted-foreground">{description}</p>}
            </header>
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
