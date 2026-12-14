import type { ReactNode } from "react";

export function PageBody({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="page-body"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6"
    >
      <div className="mx-auto flex min-h-full w-full max-w-4xl min-w-0 shrink-0 flex-col gap-4 sm:gap-6">
        {children}
      </div>
    </div>
  );
}
