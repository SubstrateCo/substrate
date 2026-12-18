import type { ComponentProps, ReactNode } from "react";

import { OptionSelect } from "@/components/forms/option-select";
import { FieldLabel } from "@/components/ui/field";
import { Item, ItemActions, ItemContent } from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";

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

export function SettingsSelect<T extends string>({
  label,
  description,
  id,
  trigger,
  ...select
}: { id: string } & Pick<ComponentProps<typeof SettingsRow>, "label" | "description"> &
  Omit<ComponentProps<typeof OptionSelect<T>>, "trigger"> & {
    trigger?: Omit<ComponentProps<typeof OptionSelect<T>>["trigger"], "id">;
  }) {
  return (
    <SettingsRow
      label={label}
      description={description}
      htmlFor={id}
      control={
        <div className="grid w-56">
          <OptionSelect {...select} trigger={{ width: "fill", ...trigger, id }} />
        </div>
      }
    />
  );
}
