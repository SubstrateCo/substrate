import { useId, type ReactNode } from "react";

import { Heading } from "@/components/ui/heading";

export function SettingsSection({
  title,
  description,
  actions,
  label,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  label?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-label={label}
      aria-labelledby={label ? undefined : `${id}-title`}
      className="grid min-w-0 gap-4"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-72 space-y-1 wrap-anywhere">
          <Heading level={2} variant="section" id={`${id}-title`}>
            {title}
          </Heading>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && (
          <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
            {actions}
          </div>
        )}
      </header>
      {children}
    </section>
  );
}

export function SettingsDetail({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="grid min-w-0 gap-4 py-5 first:pt-0 last:pb-0 @2xl/content:grid-cols-3 @2xl/content:gap-6"
    >
      <div className="max-w-sm min-w-0 space-y-2">
        <Heading level={3} id={id}>
          {title}
        </Heading>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      <div className="min-w-0 @2xl/content:col-span-2">{children}</div>
    </section>
  );
}
