import type { ReactNode } from "react";

export function PageTabBar({ children }: { children: ReactNode }) {
  return (
    <div data-slot="page-tab-bar" className="shrink-0 overflow-x-auto border-b px-4">
      <div className="grid h-10 w-max min-w-full items-center md:min-w-0">{children}</div>
    </div>
  );
}
