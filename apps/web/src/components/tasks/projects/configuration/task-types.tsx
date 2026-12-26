import type { RecordVariant } from "@substrate/contracts/objects/variants";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { ConfigurationSelect } from "./configuration-select";
import { SettingsCard, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Plus } from "lucide-react";

export function TaskTypes({
  value,
  onChange,
}: {
  value: ProjectTaskConfiguration;
  onChange: (value: ProjectTaskConfiguration) => void;
}) {
  const update = (id: string, patch: Partial<RecordVariant>) =>
    onChange({
      ...value,
      catalog: {
        ...value.catalog,
        variants: value.catalog.variants.map((variant) =>
          variant.id === id ? { ...variant, ...patch } : variant,
        ),
      },
    });
  const add = () => {
    const id = crypto.randomUUID();
    const defaultType =
      value.catalog.variants.find((variant) => variant.id === value.catalog.defaultVariantId) ??
      value.catalog.variants[0];
    if (!defaultType) return;
    const defaultLayout =
      value.layouts.find((layout) => layout.id === value.layoutByVariant[defaultType.id]) ??
      value.layouts.at(0);
    if (!defaultLayout) return;
    const variant: RecordVariant = { id, name: "New task type", fields: [] };
    if (defaultType.lifecycleId) variant.lifecycleId = defaultType.lifecycleId;
    const layoutByVariant = { ...value.layoutByVariant };
    layoutByVariant[id] = defaultLayout.id;
    onChange({
      ...value,
      catalog: {
        ...value.catalog,
        variants: [...value.catalog.variants, variant],
      },
      layoutByVariant,
    });
  };
  return (
    <SettingsSection
      title="Task types"
      actions={
        <Button size="sm" disabled={!value.layouts.length} onClick={add}>
          <Plus />
          New task type
        </Button>
      }
    >
      <SettingsCard>
        <ConfigurationSelect
          label="Default task type"
          value={value.catalog.defaultVariantId ?? value.catalog.variants[0]!.id}
          options={value.catalog.variants.filter((variant) => !variant.retired)}
          onChange={(defaultVariantId) =>
            onChange({ ...value, catalog: { ...value.catalog, defaultVariantId } })
          }
        />
      </SettingsCard>
      {value.catalog.variants.map((variant) => (
        <SettingsCard key={variant.id} label={`${variant.name || "Unnamed type"} settings`}>
          <div className="grid gap-4 md:grid-cols-3">
            <Field>
              <FieldLabel htmlFor={`type-${variant.id}`}>Type name</FieldLabel>
              <Input
                id={`type-${variant.id}`}
                value={variant.name}
                aria-invalid={!variant.name.trim()}
                aria-describedby={!variant.name.trim() ? `type-${variant.id}-error` : undefined}
                maxLength={200}
                onChange={(event) => update(variant.id, { name: event.target.value })}
              />
              {!variant.name.trim() && (
                <FieldError id={`type-${variant.id}-error`}>Enter a task type name.</FieldError>
              )}
              {variant.retired && <FieldDescription>Retired type</FieldDescription>}
            </Field>
            <ConfigurationSelect
              label="Workflow"
              value={variant.lifecycleId ?? "none"}
              options={[{ id: "none", name: "No workflow" }, ...value.catalog.lifecycles]}
              onChange={(id) => update(variant.id, { lifecycleId: id === "none" ? undefined : id })}
            />
            <ConfigurationSelect
              label="Layout"
              value={value.layoutByVariant[variant.id] ?? value.layouts[0]!.id}
              options={value.layouts}
              onChange={(id) => {
                const layoutByVariant = { ...value.layoutByVariant };
                layoutByVariant[variant.id] = id;
                onChange({ ...value, layoutByVariant });
              }}
            />
          </div>
        </SettingsCard>
      ))}
    </SettingsSection>
  );
}
