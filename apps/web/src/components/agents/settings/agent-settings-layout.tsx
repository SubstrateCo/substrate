import type { ReactNode } from "react";

import { PageBody, PageSidebarNav } from "@/components/layout/page-layout";
import type { PageSidebarNavGroup } from "@/components/layout/page-layout/page-sidebar-nav";
import { SettingsPanel, SettingsSectionMenu } from "@/components/layout/settings";

export function AgentSettingsLayout({
  groups,
  title,
  description,
  actions,
  children,
}: {
  groups: readonly PageSidebarNavGroup[];
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label="Agent settings"
      className="@container/settings flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @3xl/settings:flex-row">
        <div className="shrink-0 border-b bg-sidebar px-3 py-3 text-sidebar-foreground @3xl/settings:w-56 @3xl/settings:overflow-y-auto @3xl/settings:border-r @3xl/settings:border-b-0 @3xl/settings:py-6">
          <div className="@3xl/settings:hidden">
            <SettingsSectionMenu groups={groups} />
          </div>
          <div className="hidden @3xl/settings:block">
            <PageSidebarNav label="Settings sections" groups={groups} />
          </div>
        </div>
        <PageBody width="reading">
          <SettingsPanel title={title} description={description} actions={actions}>
            {children}
          </SettingsPanel>
        </PageBody>
      </div>
    </section>
  );
}
