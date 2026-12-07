import type { ReactNode } from "react";

import { cn } from "cn";

export function WorkConsoleLayout({
  label,
  header,
  list,
  footer,
  detail,
}: {
  label: string;
  header: ReactNode;
  list: ReactNode;
  footer?: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <section aria-label={label} className="@container/work flex min-h-0 min-w-0 flex-1 flex-col">
      {header}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 flex-col",
            detail
              ? "hidden @min-[52rem]/work:flex @min-[52rem]/work:max-w-sm @min-[52rem]/work:border-r"
              : "flex",
          )}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4">{list}</div>
          {footer && <div className="border-t px-4 py-2">{footer}</div>}
        </div>
        {detail && <div className="flex min-h-0 min-w-0 flex-1 flex-col">{detail}</div>}
      </div>
    </section>
  );
}
