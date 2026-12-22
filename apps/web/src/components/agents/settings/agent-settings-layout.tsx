import type { ReactNode } from "react";

import { PageSidebarNav } from "@/components/layout/page-layout";
import type { PageSidebarNavGroup } from "@/components/layout/page-layout/page-sidebar-nav";
import { SettingsLayout, SettingsPanel, SettingsSectionMenu } from "@/components/layout/settings";

export function AgentSettingsLayout({
  groups,
  title,
  actions,
  width,
  children,
}: {
  groups: readonly PageSidebarNavGroup[];
  title: string;
  actions?: ReactNode;
  width?: "reading" | "full";
  children: ReactNode;
}) {
  return (
    <section aria-label="Agent settings" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <SettingsLayout
        navigation={
          <>
            <div className="@3xl/settings:hidden">
              <SettingsSectionMenu groups={groups} />
            </div>
            <div className="hidden @3xl/settings:block">
              <PageSidebarNav label="Settings sections" groups={groups} />
            </div>
          </>
        }
      >
        <SettingsPanel title={title} actions={actions} width={width}>
          {children}
        </SettingsPanel>
      </SettingsLayout>
    </section>
  );
}
