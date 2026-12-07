import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-header";

export function SettingsContent({ children }: { children?: ReactNode }) {
  return (
    <div
      data-slot="settings-content"
      className="@container/content flex w-full min-w-0 flex-1 flex-col gap-4 sm:gap-6"
    >
      {children}
    </div>
  );
}

export function SettingsPanel({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SettingsContent>
      <PageHeader title={title} description={description} actions={actions} />
      {children}
    </SettingsContent>
  );
}
