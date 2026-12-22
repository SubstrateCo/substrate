import type { ReactNode } from "react";

export function SettingsLayout({
  navigation,
  children,
}: {
  navigation: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="settings-layout"
      className="@container/settings flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @3xl/settings:flex-row">
        <div className="shrink-0 border-b bg-sidebar px-3 py-3 text-sidebar-foreground @3xl/settings:w-56 @3xl/settings:overflow-y-auto @3xl/settings:border-r @3xl/settings:border-b-0 @3xl/settings:py-6">
          {navigation}
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}
