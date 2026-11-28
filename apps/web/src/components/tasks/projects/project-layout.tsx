import type { ReactNode } from "react";

export function ProjectHeaderLayout({ children }: { children: ReactNode }) {
  return <div className="shrink-0 border-b md:px-6 md:pt-6">{children}</div>;
}

export function ProjectTabLayout({ children }: { children: ReactNode }) {
  return <div className="px-4 pb-1 md:mt-4 md:px-0">{children}</div>;
}
