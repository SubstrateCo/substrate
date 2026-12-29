import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { TaskLayout, TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import { useContext, useState } from "react";

import { UnavailableTaskFields } from "../unavailable-fields";
import {
  nativeLayoutItems,
  placeLayoutItem,
  removeLayoutItem,
  reorderLayoutSection,
  updateLayoutSection,
} from "./layout-editing";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { GroupTitle } from "@/components/layout/settings/settings-card";
import {
  changeLayoutPlacement,
  initialLayoutPlacements,
  layoutVisualItemOrder,
  reflowLayoutPlacements,
} from "@/components/layout/sheet-editor/layout-grid-model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowDown, ArrowUp, X } from "lucide-react";

function PositionControls({
  name,
  index,
  count,
  onMove,
}: {
  name: string;
  index: number;
  count: number;
  onMove: (index: number) => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <span className="mr-auto text-sm text-muted-foreground">
        Position {index + 1} of {count}
      </span>
      <IconAction
        type="button"
        label={`Move ${name} up`}
        disabled={index === 0}
        onClick={() => onMove(index - 1)}
      >
        <ArrowUp aria-hidden="true" />
      </IconAction>
      <IconAction
        type="button"
        label={`Move ${name} down`}
        disabled={index === count - 1}
        onClick={() => onMove(index + 1)}
      >
        <ArrowDown aria-hidden="true" />
      </IconAction>
    </div>
  );
}

export function LayoutSectionSettings({
  section,
  layout,
  onChange,
}: {
  section: TaskLayoutSection;
  layout: TaskLayout;
  onChange: (layout: TaskLayout) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const index = layout.sections.findIndex((candidate) => candidate.id === section.id);
  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-5 p-4">
      <GroupTitle title="Section settings" />
      <div className="grid gap-2">
        <Label htmlFor={`section-name-${section.id}`}>Section name</Label>
        <Input
          id={`section-name-${section.id}`}
          value={section.name}
          maxLength={200}
          onChange={(event) =>
            onChange(updateLayoutSection(layout, section.id, { name: event.target.value }))
          }
        />
      </div>
      <div className="grid gap-2">
        <span className="text-sm font-medium">Columns</span>
        <OptionSelect
          value={String(section.columns)}
          options={[
            { value: "1", label: "One column" },
            { value: "2", label: "Two columns" },
          ]}
          onChange={(columns) => {
            onChange(
              updateLayoutSection(layout, section.id, {
                columns: columns === "2" ? 2 : 1,
                placements: undefined,
              }),
            );
          }}
          trigger={{ "aria-label": `Columns for ${section.name}`, width: "fill" }}
        />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-pressed={section.collapsed}
        onClick={() =>
          onChange(updateLayoutSection(layout, section.id, { collapsed: !section.collapsed }))
        }
      >
        {section.collapsed ? "Starts collapsed" : "Starts expanded"}
      </Button>
      {layout.sections.length > 1 && (
        <PositionControls
          name={`section ${section.name}`}
          index={index}
          count={layout.sections.length}
          onMove={(to) => onChange(reorderLayoutSection(layout, section.id, to))}
        />
      )}
      <div className="grid border-t pt-4">
        <Button
          type="button"
          variant="destructive-ghost"
          size="sm"
          onClick={() => setConfirm(true)}
        >
          Remove section
        </Button>
      </div>
      {confirm && (
        <ConfirmDialog
          title={`Remove “${section.name}”?`}
          description="Its blocks move to Other fields and sections on the task sheet. You can add them again from the block library. No task data is deleted."
          destructive
          confirmLabel="Remove section"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            onChange({
              ...layout,
              sections: layout.sections.filter((candidate) => candidate.id !== section.id),
            });
            setConfirm(false);
          }}
        />
      )}
    </div>
  );
}

export function LayoutBlockSettings({
  item,
  section,
  layout,
  configuration,
  onChange,
  onClose,
}: {
  item: string;
  section: TaskLayoutSection;
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  onChange: (layout: TaskLayout) => void;
  onClose: () => void;
}) {
  const name = useContext(UnavailableTaskFields).has(item)
    ? "Unavailable field"
    : (configuration.fields.find((field) => field.id === item)?.name ??
      nativeLayoutItems.find((block) => block.id === item)?.name ??
      "Unavailable field");
  const placements = initialLayoutPlacements(section);
  const current = placements[item]!;
  const order = layoutVisualItemOrder(section);
  const index = order.indexOf(item);
  const move = (to: number) => {
    const other = order[to]!;
    const adjacent = placements[other]!;
    const items = [...order];
    items[index] = other;
    items[to] = item;
    const swapped = reflowLayoutPlacements(items, {
      ...placements,
      [item]: { ...current, x: adjacent.x, y: adjacent.y },
      [other]: { ...adjacent, x: current.x, y: current.y },
    });
    onChange(updateLayoutSection(layout, section.id, { items, placements: swapped }));
  };
  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-5 p-4" aria-label={`Settings for ${name}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium wrap-anywhere">{name}</span>
        <IconAction type="button" label="Close block settings" onClick={onClose}>
          <X aria-hidden="true" />
        </IconAction>
      </div>
      <fieldset className="grid min-w-0 grid-cols-4 gap-1">
        <legend className="mb-2 text-sm font-medium">Width</legend>
        {[
          { w: 4, label: "⅓", title: "One third" },
          { w: 6, label: "½", title: "Half" },
          { w: 8, label: "⅔", title: "Two thirds" },
          { w: 12, label: "Full", title: "Full" },
        ].map(({ w, label, title }) => (
          <Button
            key={w}
            type="button"
            variant="outline"
            aria-label={`${title} width`}
            aria-pressed={current.w === w}
            onClick={() =>
              onChange(
                updateLayoutSection(
                  layout,
                  section.id,
                  changeLayoutPlacement(section, item, { ...current, w }),
                ),
              )
            }
          >
            {label}
          </Button>
        ))}
      </fieldset>
      {layout.sections.length > 1 && (
        <div className="grid gap-2">
          <span className="text-sm font-medium">Section</span>
          <OptionSelect
            value={section.id}
            options={layout.sections.map((candidate) => ({
              value: candidate.id,
              label: candidate.name,
            }))}
            onChange={(id) => {
              const target = layout.sections.find((candidate) => candidate.id === id);
              if (target && target.id !== section.id)
                onChange(placeLayoutItem(layout, item, target.id));
            }}
            trigger={{ "aria-label": `Section for ${name}`, width: "fill" }}
          />
        </div>
      )}
      <PositionControls name={name} index={index} count={order.length} onMove={move} />
      <div className="grid min-w-0 grid-cols-1 border-t pt-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="Move to Other fields and sections"
          onClick={() => {
            onChange(removeLayoutItem(layout, item));
            onClose();
          }}
        >
          Move to other fields
        </Button>
      </div>
    </div>
  );
}
