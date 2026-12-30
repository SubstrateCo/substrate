import { useId, type ReactNode } from "react";

import { toneBorder } from "@/components/feedback/badges/tag-styles";
import { Heading } from "@/components/ui/heading";
import { cva } from "class-variance-authority";

const cardVariants = cva("min-w-0 overflow-hidden rounded-xl border bg-card shadow-surface", {
  variants: { tone: { default: "", destructive: toneBorder.destructive } },
});

const groupTitleVariants = cva("min-w-0 space-y-1 wrap-anywhere", {
  variants: { actions: { true: "flex-1 basis-48" } },
});

export function SettingsCard({
  title,
  description,
  label,
  tone = "default",
  divided = false,
  footer,
  children,
}: {
  title?: string;
  description?: ReactNode;
  label?: string;
  tone?: "default" | "destructive";
  /** Divides direct child rows (`SettingsDetail` or `SettingsRow`) with hairline rules. */
  divided?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-label={label}
      aria-labelledby={!label && title ? `${id}-title` : undefined}
      className={cardVariants({ tone })}
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 p-4 sm:gap-4 sm:p-5">
        {(title || description) && (
          <GroupTitle id={`${id}-title`} title={title} description={description} />
        )}
        {divided ? (
          <div className="min-w-0 divide-y *:data-[slot=item]:rounded-none *:data-[slot=item]:not-last:border-b-border">
            {children}
          </div>
        ) : (
          children
        )}
      </div>
      {footer && <div className="border-t bg-inset px-4 py-3 sm:px-5">{footer}</div>}
    </section>
  );
}

export function GroupTitle({
  id,
  title,
  description,
  actions,
}: {
  id?: string;
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  const text = (
    <div className={groupTitleVariants({ actions: Boolean(actions) })}>
      {title && (
        <Heading level={3} id={id}>
          {title}
        </Heading>
      )}
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  );
  if (!actions) return text;
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      {text}
      <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</div>
    </div>
  );
}

export function SettingsList({
  title,
  description,
  label,
  hidden,
  children,
}: {
  title?: string;
  description?: ReactNode;
  label?: string;
  hidden?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-3">
      {(title || description) && (
        <GroupTitle id={`${id}-title`} title={title} description={description} />
      )}
      <ul
        aria-label={label}
        aria-labelledby={title ? `${id}-title` : undefined}
        aria-hidden={hidden || undefined}
        // Item draws its own transparent border, which would hide the dividers between rows.
        className="divide-y overflow-hidden rounded-xl border bg-card shadow-surface *:data-[slot=item]:rounded-none *:data-[slot=item]:not-last:border-b-border"
      >
        {children}
      </ul>
    </div>
  );
}

export function SettingsNote({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
      {icon && <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon}</span>}
      <div className="min-w-0">{children}</div>
    </div>
  );
}
