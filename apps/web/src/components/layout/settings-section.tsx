import { useId, type ComponentProps, type ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { toneBorder } from "@/components/feedback/badges/tag-styles";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { Button } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/field";
import { Heading } from "@/components/ui/heading";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { cn } from "cn";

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

export function SettingsCard({
  title,
  description,
  label,
  tone = "default",
  footer,
  className,
  children,
}: {
  title?: string;
  description?: ReactNode;
  label?: string;
  tone?: "default" | "destructive";
  footer?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-label={label}
      aria-labelledby={!label && title ? `${id}-title` : undefined}
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border bg-card",
        tone === "destructive" && toneBorder.destructive,
      )}
    >
      <div className={cn("grid min-w-0 grid-cols-1 gap-3 p-4 sm:gap-4 sm:p-5", className)}>
        {(title || description) && <GroupTitle id={`${id}-title`} {...{ title, description }} />}
        {children}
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
    <div className={cn("min-w-0 space-y-1 wrap-anywhere", actions && "flex-1 basis-48")}>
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

export function SettingsDetail({
  title,
  description,
  descriptionId,
  children,
}: {
  title: string;
  /** Help for the row, under its title. A field points its `aria-describedby` at `descriptionId`. */
  description?: ReactNode;
  descriptionId?: string;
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
        {description && (
          <p id={descriptionId} className="text-sm text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <div className="min-w-0 @2xl/content:col-span-2">{children}</div>
    </section>
  );
}

export function SettingsRow({
  label,
  description,
  htmlFor,
  control,
  children,
}: {
  label: string;
  description?: ReactNode;
  htmlFor?: string;
  control: ReactNode;
  /** Full-width detail under the row, such as a live test result. */
  children?: ReactNode;
}) {
  return (
    <Item>
      <div className="min-w-0 flex-1 basis-56 wrap-anywhere">
        <ItemContent>
          {htmlFor ? (
            <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
          ) : (
            <p className="font-medium">{label}</p>
          )}
          {description && <p className="text-muted-foreground">{description}</p>}
        </ItemContent>
      </div>
      <div className="max-w-full min-w-0">
        <ItemActions>
          <div className="flex min-w-0 flex-wrap items-center gap-2">{control}</div>
        </ItemActions>
      </div>
      {children && <div className="grid min-w-0 basis-full gap-2">{children}</div>}
    </Item>
  );
}

/**
 * Rows inside a `SettingsCard`, split by dividers. The card owns the inset, so the rows line up
 * with the card's title and with `SettingsDetail` content in the cards around them.
 */
export function SettingsRows({ children }: { children: ReactNode }) {
  return (
    <div className="min-w-0 divide-y *:data-[slot=item]:rounded-none *:data-[slot=item]:px-0 *:data-[slot=item]:not-last:border-b-border *:data-[slot=item]:first:pt-0 *:data-[slot=item]:last:pb-0">
      {children}
    </div>
  );
}

export function SettingsToggle({
  label,
  description,
  id,
  ...toggle
}: { id: string } & Pick<ComponentProps<typeof SettingsRow>, "label" | "description"> &
  ComponentProps<typeof Switch>) {
  return (
    <SettingsRow
      label={label}
      description={description}
      htmlFor={id}
      control={<Switch id={id} {...toggle} />}
    />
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
      {(title || description) && <GroupTitle id={`${id}-title`} {...{ title, description }} />}
      <ul
        aria-label={label}
        aria-labelledby={title ? `${id}-title` : undefined}
        aria-hidden={hidden || undefined}
        // Item draws its own transparent border, which would hide the dividers between rows.
        className="divide-y overflow-hidden rounded-xl border bg-card *:data-[slot=item]:rounded-none *:data-[slot=item]:not-last:border-b-border"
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

export function SettingsFooter({
  dirty,
  pending = false,
  error,
  form,
  onSave,
  onDiscard,
}: {
  dirty: boolean;
  pending?: boolean;
  error?: ReactNode;
  form?: string;
  onSave?: () => void;
  onDiscard: () => void;
}) {
  return (
    <footer className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-2">
      <div className="mr-auto min-w-0 text-sm wrap-anywhere">
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : (
          <p role="status" className="text-muted-foreground">
            {dirty ? "Unsaved changes" : "All changes saved"}
          </p>
        )}
      </div>
      <div className="flex max-w-full min-w-0 flex-wrap gap-2">
        {dirty && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onPointerDown={keepFocusOnPointerDown}
            onClick={onDiscard}
          >
            Discard
          </Button>
        )}
        <PendingButton
          type={onSave ? "button" : "submit"}
          form={form}
          pending={pending}
          disabled={!dirty}
          onClick={onSave}
        >
          Save
        </PendingButton>
      </div>
    </footer>
  );
}
