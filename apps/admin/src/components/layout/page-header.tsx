import type { ReactNode } from "react";

import { Heading } from "@/components/ui/heading";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header
      data-slot="page-header"
      className="flex shrink-0 flex-wrap items-start justify-between gap-x-4 gap-y-2"
    >
      <div className="min-w-0 flex-1 basis-60 space-y-1 max-sm:basis-auto">
        <Heading level={1} variant="page">
          <span className="wrap-anywhere">{title}</span>
        </Heading>
        <p className="text-sm wrap-anywhere text-muted-foreground">{description}</p>
      </div>
      {actions && (
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
