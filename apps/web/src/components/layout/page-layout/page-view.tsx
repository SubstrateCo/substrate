import type { ComponentProps, ReactNode } from "react";

import { PageBody } from "@/components/layout/page-layout/page-body";

export function PageView({
  header,
  navigation,
  width = "full",
  scroll = "page",
  children,
}: {
  header: ReactNode;
  navigation?: ReactNode;
  width?: ComponentProps<typeof PageBody>["width"];
  scroll?: ComponentProps<typeof PageBody>["scroll"];
  children: ReactNode;
}) {
  return (
    <div data-slot="page-view" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0">{header}</div>
      {navigation && <div className="shrink-0">{navigation}</div>}
      <PageBody width={width} scroll={scroll}>
        {children}
      </PageBody>
    </div>
  );
}
