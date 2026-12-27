import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import { taskConfigurationLimits } from "@substrate/contracts/tasks/configuration";
import { standardTaskLayout, type TaskLayout } from "@substrate/contracts/tasks/layouts";

import { useState } from "react";

import { LayoutEditor } from "./layouts/layout-editor";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { Plus } from "lucide-react";

export function TaskLayouts({
  value,
  onChange,
}: {
  value: ProjectTaskConfiguration;
  onChange: (value: ProjectTaskConfiguration) => void;
}) {
  const [openedId, setOpenedId] = useState<string>();
  const opened = value.layouts.find((layout) => layout.id === openedId);
  const atCapacity = value.layouts.length >= taskConfigurationLimits.layouts;
  const change = (next: TaskLayout) => {
    if (value.canEdit)
      onChange({
        ...value,
        layouts: value.layouts.map((layout) => (layout.id === next.id ? next : layout)),
      });
  };
  const create = (source?: TaskLayout) => {
    if (!value.canEdit || atCapacity) return;
    const id = crypto.randomUUID();
    const next: TaskLayout = source
      ? {
          ...source,
          id,
          name: `${source.name} copy`,
          sections: source.sections.map((section) => ({
            ...section,
            id: crypto.randomUUID(),
            items: [...section.items],
            ...(section.placements && {
              placements: Object.fromEntries(
                Object.entries(section.placements).map(([item, placement]) => [
                  item,
                  { ...placement },
                ]),
              ),
            }),
          })),
        }
      : { ...standardTaskLayout(id), name: `Layout ${value.layouts.length + 1}` };
    onChange({ ...value, layouts: [...value.layouts, next] });
    setOpenedId(id);
  };
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-1 gap-2">
          <Heading level={2} variant="section">
            Task layouts
          </Heading>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!value.canEdit || atCapacity}
          onClick={() => create()}
        >
          <Plus aria-hidden="true" />
          New layout
        </Button>
      </div>
      {atCapacity && (
        <p className="text-sm text-muted-foreground">
          Layout limit reached ({taskConfigurationLimits.layouts}). Edit an existing layout, or
          discard unsaved changes to add a different layout.
        </p>
      )}
      {!value.canEdit && (
        <p className="text-sm text-muted-foreground">
          You can view these layouts, but you cannot change them.
        </p>
      )}
      <div className="grid gap-2" aria-label="Task layouts">
        {value.layouts.map((layout) => {
          const assigned = value.catalog.variants.filter(
            (variant) =>
              (value.layoutByVariant[variant.id] ?? value.layouts.at(0)?.id) === layout.id,
          );
          return (
            <Item key={layout.id} size="xs">
              <ItemContent>
                <ItemTitle>{layout.name || "Untitled layout"}</ItemTitle>
                <ItemDescription>
                  {assigned.map((variant) => variant.name).join(", ") || "Not assigned"}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`${value.canEdit ? "Edit" : "View"} layout ${layout.name}`}
                  onClick={() => setOpenedId(layout.id)}
                >
                  {value.canEdit ? "Edit layout" : "View layout"}
                </Button>
              </ItemActions>
            </Item>
          );
        })}
        {!value.layouts.length && (
          <p className="text-sm text-muted-foreground">
            Create a layout to start designing the task sheet.
          </p>
        )}
      </div>
      {!!value.catalog.variants.length && !!value.layouts.length && (
        <div className="grid gap-4">
          <Heading level={3} variant="title">
            Layout assignments
          </Heading>
          {value.catalog.variants.map((variant) => (
            <div key={variant.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm">
                {variant.name}
                {variant.retired ? " · Retired" : ""}
              </span>
              <OptionSelect
                value={value.layoutByVariant[variant.id] ?? value.layouts.at(0)?.id}
                disabled={!value.canEdit}
                options={value.layouts.map((layout) => ({
                  value: layout.id,
                  label: layout.name || "Untitled layout",
                }))}
                onChange={(id) => {
                  if (value.canEdit)
                    onChange({
                      ...value,
                      layoutByVariant: { ...value.layoutByVariant, [variant.id]: id },
                    });
                }}
                trigger={{ "aria-label": `Layout for ${variant.name}` }}
              />
            </div>
          ))}
        </div>
      )}
      {opened && (
        <LayoutEditor
          key={opened.id}
          layout={opened}
          configuration={value}
          onChange={change}
          onDuplicate={() => create(opened)}
          onClose={() => setOpenedId(undefined)}
        />
      )}
    </div>
  );
}
