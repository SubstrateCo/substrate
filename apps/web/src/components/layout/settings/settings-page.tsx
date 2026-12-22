import type { ReactNode } from "react";

import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageView } from "@/components/layout/page-layout/page-view";

export function SettingsPanel({
  title,
  actions,
  width = "reading",
  children,
}: {
  title: string;
  actions?: ReactNode;
  width?: "reading" | "full";
  children?: ReactNode;
}) {
  return (
    <PageView header={<PageHeader title={title} actions={actions} />} width={width}>
      <div data-slot="settings-content" className="@container/content flex min-w-0 flex-col gap-6">
        {children}
      </div>
    </PageView>
  );
}
